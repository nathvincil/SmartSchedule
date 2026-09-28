import type { SchedEvent } from "./types";

// Only source-owned schedule fields may change. Personal notes, tasks, reminders,
// IDs, device links, and course associations are deliberately outside this list.
export const SCHEDULE_FIELDS = ["title", "date", "start", "end", "endDate", "allDay", "recurrence", "recurrenceEnd", "recurrenceStepDays", "room"] as const;
export type ScheduleFields = Pick<SchedEvent, typeof SCHEDULE_FIELDS[number]>;
export type RevisionRow = {
  index: number;
  incoming: ScheduleFields;
  existingId?: string;
  before?: ScheduleFields;
  changes: (typeof SCHEDULE_FIELDS[number])[];
  protectedFields: (typeof SCHEDULE_FIELDS[number])[];
  status: "added" | "changed" | "unchanged" | "ambiguous";
};
export type ScheduleRevisionPlan = { targetId: string; jobId: string; rows: RevisionRow[]; unseen: number; fingerprint: string; sourceFingerprint: string };
export const scheduleFields = (event: Partial<SchedEvent>): ScheduleFields => Object.fromEntries(SCHEDULE_FIELDS.map((key) => [key, event[key]])) as ScheduleFields;
export const revisionSourceFingerprint = (events: Partial<SchedEvent>[]) => JSON.stringify(events.map(scheduleFields));
const normalized = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const equal = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
export function revisionFingerprint(events: SchedEvent[]): string {
  return JSON.stringify(events.map((event) => [event.id, scheduleFields(event), event.importBaseline, !!event.cancelled, !!event.deviceDeletePending]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
}
export function planScheduleRevision(targetId: string, jobId: string, existing: SchedEvent[], incoming: Partial<SchedEvent>[], overrides: Record<number, string> = {}): ScheduleRevisionPlan {
  const active = existing.filter((event) => !event.cancelled && !event.deviceDeletePending);
  const used = new Set<string>();
  const rows = incoming.map((event, index): RevisionRow => {
    const candidates = overrides[index] === "new" ? [] : overrides[index]
      ? active.filter((old) => old.id === overrides[index])
      : active.filter((old) => normalized(old.title) === normalized(event.title || "") && old.date === event.date
        && (old.recurrence || "none") === (event.recurrence || "none") && !!old.allDay === !!event.allDay);
    const repeatedIncoming = !overrides[index] && incoming.some((other, i) => i !== index && normalized(other.title || "") === normalized(event.title || "") && other.date === event.date);
    const match = candidates.length === 1 && !repeatedIncoming && !used.has(candidates[0].id) ? candidates[0] : undefined;
    if (!match) return { index, incoming: scheduleFields(event), changes: [], protectedFields: [], status: candidates.length || repeatedIncoming || (overrides[index] && overrides[index] !== "new") ? "ambiguous" : "added" };
    used.add(match.id);
    // An unreadable/cropped room is absent information, not an instruction to
    // clear it. An explicit empty value can still be reviewed as a removal.
    const changes = SCHEDULE_FIELDS.filter((key) => !(key === "room" && event.room === undefined) && !equal(match[key], event[key]));
    const protectedFields = changes.filter((key) => !match.importBaseline || !equal(match[key], match.importBaseline[key]));
    return { index, incoming: scheduleFields(event), existingId: match.id, before: scheduleFields(match), changes, protectedFields,
      status: changes.length ? "changed" : "unchanged" };
  });
  return { targetId, jobId, rows, unseen: active.filter((event) => !used.has(event.id)).length, fingerprint: revisionFingerprint(existing), sourceFingerprint: revisionSourceFingerprint(incoming) };
}
