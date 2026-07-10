import type { SchedEvent } from "./types";

function uniqueDates(dates: (string | undefined)[]): string[] {
  return [...new Set(dates.filter(Boolean) as string[])].sort();
}

export function isRecurringEvent(event?: Pick<SchedEvent, "recurrence"> | null): boolean {
  return !!event?.recurrence && event.recurrence !== "none";
}

export function recurringOccurrenceDone(event: Pick<SchedEvent, "recurrence" | "done" | "doneDates" | "undoneDates">, date: string): boolean {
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

export function detachRecurringOccurrencePatch(
  series: Pick<SchedEvent, "exDates" | "doneDates" | "undoneDates">,
  date: string,
): Partial<SchedEvent> {
  return {
    exDates: uniqueDates([...(series.exDates || []), date]),
    doneDates: uniqueDates((series.doneDates || []).filter((value) => value !== date)),
    undoneDates: uniqueDates((series.undoneDates || []).filter((value) => value !== date)),
  };
}

export function detachedRecurringOccurrenceDraft(
  event: SchedEvent,
  patch: Partial<SchedEvent> = {},
): Omit<SchedEvent, "id"> {
  const {
    id: _id,
    recurrence: _recurrence,
    recurrenceEnd: _recurrenceEnd,
    recurrenceStepDays: _recurrenceStepDays,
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
    origin: _origin,
    ...rest
  } = event;
  return { ...rest, ...patch, date: patch.date || event.date, recurrence: "none" };
}
