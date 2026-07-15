import dayjs from "dayjs";
import { fromMin, todayISO, toMin } from "./date";
import { isDuplicateLikeEvent, mergeDuplicateEventPair } from "./eventIdentity";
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

export function looksLikeAllDayRange(start?: string | null, end?: string | null): boolean {
  const s = normalizeTimeValue(start);
  const e = normalizeTimeValue(end);
  if (!s || !e) return false;
  const startMin = toMin(s);
  const endMin = toMin(e);
  // Treat common "full-day but stored as timed" shapes as all-day, including
  // imports that land on 23:58/23:59 instead of using an explicit all-day flag.
  return startMin === 0 && endMin >= 23 * 60 + 45;
}

/** Ensure imported / AI-extracted drafts have valid date + time fields before entering the store. */
export function sanitizeEventTasks(tasks?: SchedEvent["tasks"]): SchedEvent["tasks"] | undefined {
  if (!Array.isArray(tasks)) return undefined;
  const seen = new Set<string>();
  const out: NonNullable<SchedEvent["tasks"]> = [];
  for (const task of tasks) {
    const text = typeof task?.text === "string" ? task.text.trim() : "";
    if (!text) continue;
    const rawId = typeof task.id === "string" ? task.id.trim() : "";
    const baseId = rawId || `task-${out.length}-${text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "item"}`;
    let id = baseId;
    let suffix = 2;
    while (seen.has(id)) id = `${baseId}-${suffix++}`;
    seen.add(id);
    out.push({ id, text, done: !!task.done });
  }
  return out.length ? out : undefined;
}

export function sanitizeEventDraft<T extends Partial<SchedEvent>>(e: T): Omit<SchedEvent, "id"> {
  const date = normalizeDateValue(e.date);
  const reminder = !!e.reminder;
  const allDay = !reminder && (!!e.allDay || looksLikeAllDayRange(e.start, e.end));
  const start = allDay ? "00:00" : normalizeTimeValue(e.start) || (reminder ? "00:00" : "09:00");
  let end = allDay ? "23:59" : normalizeTimeValue(e.end);
  if (reminder) end = end || start;
  else if (!end || toMin(end) <= toMin(start)) end = fromMin(toMin(start) + 60);
  const title = (e.title || "").trim() || "Untitled";
  const tasks = sanitizeEventTasks(e.tasks);
  return {
    ...e,
    title,
    date,
    start,
    end,
    allDay,
    reminder,
    category: e.category || "other",
    tasks,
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

export interface EventRepairResult {
  events: SchedEvent[];
  removedIds: string[];
  mergedInto: Record<string, string>;
  changed: boolean;
}

/**
 * Retroactive event repair:
 *   1. sanitize full-day timed imports into true all-day items;
 *   2. collapse duplicate-looking copies across imported, local, and device-calendar events;
 *   3. keep the richer/local event while adopting device sync ids from the duplicate.
 *
 * This is intentionally stricter than "same hour overlaps": titles must be exact or very close,
 * course components/series identities are respected, and distinct events remain separate.
 */
export function repairEventCollection(events: SchedEvent[]): EventRepairResult {
  const entries = events.map((event, index) => ({ event: sanitizeStoredEvent(event), index, removed: false }));
  let changed = entries.some(({ event }, index) => sanitizedChanged(events[index], event));
  const removedIds: string[] = [];
  const mergedInto: Record<string, string> = {};

  // Canonical invariant: the persisted store/cloud payload may contain many
  // virtual occurrences for display, but it must never contain two records with
  // the same id. If an old build accidentally saved an expanded occurrence, keep
  // the best canonical base record and fold useful metadata back into it.
  const byId = new Map<string, number>();
  for (let i = 0; i < entries.length; i++) {
    const current = entries[i];
    if (current.removed || !current.event.id) continue;
    const existingIdx = byId.get(current.event.id);
    if (existingIdx === undefined) {
      byId.set(current.event.id, i);
      continue;
    }
    const existing = entries[existingIdx];
    const primaryIsExisting = sameIdQuality(existing.event, existing.index) >= sameIdQuality(current.event, current.index);
    const keepIdx = primaryIsExisting ? existingIdx : i;
    const dropIdx = primaryIsExisting ? i : existingIdx;
    entries[keepIdx].event = mergeSameIdEventPair(entries[keepIdx].event, entries[dropIdx].event);
    entries[dropIdx].removed = true;
    byId.set(current.event.id, keepIdx);
    removedIds.push(current.event.id);
    mergedInto[current.event.id] = entries[keepIdx].event.id;
    changed = true;
  }

  const dates = [...new Set(entries.map((entry) => entry.event.date))];

  for (const date of dates) {
    let mergedThisDate = true;
    while (mergedThisDate) {
      mergedThisDate = false;
      outer:
      for (let i = 0; i < entries.length; i++) {
        if (entries[i].removed || entries[i].event.date !== date) continue;
        for (let j = i + 1; j < entries.length; j++) {
          if (entries[j].removed || entries[j].event.date !== date) continue;
          const first = entries[i].event;
          const second = entries[j].event;
          if (!isDuplicateLikeEvent(first, second)) continue;
          const merged = mergeDuplicateEventPair(first, second);
          const keepIdx = entries[i].event.id === merged.keptId ? i : j;
          const dropIdx = keepIdx === i ? j : i;
          entries[keepIdx].event = sanitizeStoredEvent(merged.event);
          entries[dropIdx].removed = true;
          removedIds.push(merged.removedId);
          mergedInto[merged.removedId] = merged.keptId;
          changed = true;
          mergedThisDate = true;
          break outer;
        }
      }
    }
  }

  return {
    events: entries.filter((entry) => !entry.removed).sort((a, b) => a.index - b.index).map((entry) => entry.event),
    removedIds,
    mergedInto,
    changed,
  };
}

function sameIdQuality(e: SchedEvent, originalIndex: number): number {
  let score = 1000 - originalIndex / 1000;
  if (e.recurrence && e.recurrence !== "none") score += 30;
  if (!e.cancelled) score += 20;
  if (e.origin !== "device") score += 16;
  if (e.deviceDirty) score += 8;
  if (e.importJobId) score += 5;
  if (e.courseId) score += 4;
  if (e.location?.trim()) score += 2;
  if (e.notes?.trim()) score += 2;
  if (e.extId || Object.keys(e.deviceSyncIds || {}).length) score += 2;
  return score;
}

function uniqueStrings(a?: string[], b?: string[]): string[] | undefined {
  const values = [...new Set([...(a || []), ...(b || [])].filter(Boolean))];
  return values.length ? values : undefined;
}

function mergeEventTasks(a?: SchedEvent["tasks"], b?: SchedEvent["tasks"]): SchedEvent["tasks"] | undefined {
  const byId = new Map<string, NonNullable<SchedEvent["tasks"]>[number]>();
  const byText = new Map<string, string>();
  // `a` belongs to the canonical event. Preserve its explicit completion
  // state while still adopting checklist items that only exist on `b`.
  for (const task of [...(a || []), ...(b || [])]) {
    const text = task.text.trim();
    if (!text) continue;
    const textKey = text.toLowerCase().replace(/\s+/g, " ");
    const existingId = task.id ? task.id : byText.get(textKey);
    const existing = existingId ? byId.get(existingId) : undefined;
    const id = existing?.id || task.id || textKey;
    byText.set(textKey, id);
    byId.set(id, existing ? { ...task, ...existing, id, text: existing.text || text, done: !!existing.done } : { ...task, text, id });
  }
  const tasks = [...byId.values()];
  return tasks.length ? tasks : undefined;
}

function mergeSameIdEventPair(primary: SchedEvent, secondary: SchedEvent): SchedEvent {
  const deviceSyncIds = { ...(secondary.deviceSyncIds || {}), ...(primary.deviceSyncIds || {}) };
  const merged = {
    ...secondary,
    ...primary,
    extId: primary.extId || secondary.extId,
    deviceSyncIds: Object.keys(deviceSyncIds).length ? deviceSyncIds : undefined,
    deviceDirty: !!(primary.deviceDirty || secondary.deviceDirty) || undefined,
    deviceDeletePending: !!(primary.deviceDeletePending || secondary.deviceDeletePending) || undefined,
    deviceLocalEditAt: Math.max(primary.deviceLocalEditAt || 0, secondary.deviceLocalEditAt || 0) || undefined,
    deviceLocalRevision: Math.max(primary.deviceLocalRevision || 0, secondary.deviceLocalRevision || 0) || undefined,
    deviceRemoteModifiedAt: Math.max(primary.deviceRemoteModifiedAt || 0, secondary.deviceRemoteModifiedAt || 0) || undefined,
    deviceSyncBaseline: primary.deviceSyncBaseline || secondary.deviceSyncBaseline,
    doneDates: uniqueStrings(primary.doneDates, secondary.doneDates),
    undoneDates: uniqueStrings(primary.undoneDates, secondary.undoneDates),
    exDates: uniqueStrings(primary.exDates, secondary.exDates),
    tasks: mergeEventTasks(primary.tasks, secondary.tasks),
    location: primary.location?.trim() || secondary.location?.trim() || undefined,
    notes: primary.notes?.trim() || secondary.notes?.trim() || undefined,
  };
  return sanitizeStoredEvent(merged);
}

function sanitizedChanged(before: SchedEvent, after: SchedEvent): boolean {
  return before.title !== after.title ||
    before.date !== after.date ||
    before.start !== after.start ||
    before.end !== after.end ||
    !!before.allDay !== !!after.allDay ||
    !!before.reminder !== !!after.reminder ||
    before.category !== after.category;
}

export function collapseDuplicateEvents(events: SchedEvent[]): SchedEvent[] {
  return repairEventCollection(events).events;
}
