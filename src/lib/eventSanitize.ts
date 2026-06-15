import dayjs from "dayjs";
import { fromMin, todayISO, toMin } from "./date";
import type { SchedEvent } from "./types";

const TIME_RE = /^(\d{1,2}):(\d{2})$/;

export function compareEventTimes(a?: string | null, b?: string | null): number {
  return (a || "").localeCompare(b || "");
}

export function normalizeTimeValue(raw?: string | null): string | null {
  if (!raw) return null;
  const m = raw.trim().match(TIME_RE);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function normalizeDateValue(raw?: string | null): string {
  const t = (raw || "").trim();
  if (t && dayjs(t).isValid()) return dayjs(t).format("YYYY-MM-DD");
  return todayISO();
}

/** Ensure imported / AI-extracted drafts have valid date + time fields before entering the store. */
export function sanitizeEventDraft<T extends Partial<SchedEvent>>(e: T): Omit<SchedEvent, "id"> {
  const date = normalizeDateValue(e.date);
  const start = normalizeTimeValue(e.start) || "09:00";
  let end = normalizeTimeValue(e.end);
  if (!end || toMin(end) <= toMin(start)) end = fromMin(toMin(start) + 60);
  const title = (e.title || "").trim() || "Untitled";
  return {
    ...e,
    title,
    date,
    start,
    end,
    category: e.category || "other",
  } as Omit<SchedEvent, "id">;
}

/** Re-hydrate / repair a stored event without changing its id. */
export function sanitizeStoredEvent(e: SchedEvent): SchedEvent {
  const draft = sanitizeEventDraft(e);
  return { ...draft, id: e.id };
}

export function sanitizeStoredEvents(events: SchedEvent[]): SchedEvent[] {
  return events.map(sanitizeStoredEvent);
}
