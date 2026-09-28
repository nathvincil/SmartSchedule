import type { SchedEvent } from "./types";

const FULL_DAY_END_MIN = 23 * 60 + 45;
const STOP_WORDS = new Set(["a", "an", "and", "at", "for", "from", "in", "of", "on", "the", "to", "with"]);

function minOf(hhmm?: string | null): number {
  if (!hhmm || !hhmm.includes(":")) return 0;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

function durationMin(e: Pick<SchedEvent, "start" | "end">): number {
  const start = minOf(e.start);
  const end = minOf(e.end);
  return end < start ? end + 1440 - start : end - start;
}

function overlapMin(a: Pick<SchedEvent, "start" | "end">, b: Pick<SchedEvent, "start" | "end">): number {
  return Math.max(0, Math.min(minOf(a.start) + durationMin(a), minOf(b.start) + durationMin(b)) - Math.max(minOf(a.start), minOf(b.start)));
}

function isFullDayShape(e: Pick<SchedEvent, "start" | "end" | "allDay">): boolean {
  return !!e.allDay || (minOf(e.start) === 0 && minOf(e.end) >= FULL_DAY_END_MIN);
}

export function normalizeEventTitleForMatch(title?: string): string {
  return (title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\.\.\./g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function titleTokens(title?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of normalizeEventTitleForMatch(title).split(" ")) {
    if (!token || STOP_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

export function eventTitleSimilarity(a?: string, b?: string): number {
  const A = normalizeEventTitleForMatch(a);
  const B = normalizeEventTitleForMatch(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  const shorter = A.length <= B.length ? A : B;
  const longer = A.length > B.length ? A : B;
  if (shorter.length >= 8 && longer.includes(shorter)) return Math.max(0.86, shorter.length / longer.length);

  const aTokens = titleTokens(a);
  const bTokens = titleTokens(b);
  if (!aTokens.length || !bTokens.length) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let shared = 0;
  for (const token of aSet) if (bSet.has(token)) shared++;
  const union = new Set([...aTokens, ...bTokens]).size || 1;
  const coverage = shared / Math.min(aSet.size, bSet.size);
  const jaccard = shared / union;
  return Math.max(jaccard, coverage * 0.9);
}

function hasDifferentCourseIdentity(a: SchedEvent, b: SchedEvent): boolean {
  const component = (title: string) => title.match(/\b(lec(?:ture)?|tut(?:orial)?|lab(?:oratory)?)\b/i)?.[1].toLowerCase().slice(0, 3);
  const aComponent = component(a.title);
  const bComponent = component(b.title);
  if (aComponent && bComponent && aComponent !== bComponent) return true;
  if (a.courseId && b.courseId && a.courseId === b.courseId && a.courseComponent && b.courseComponent && a.courseComponent !== b.courseComponent) {
    return true;
  }
  if (a.seriesKey && b.seriesKey && a.seriesKey !== b.seriesKey && eventTitleSimilarity(a.title, b.title) < 0.98) {
    return true;
  }
  if (a.courseItemId && b.courseItemId && a.courseItemId !== b.courseItemId && eventTitleSimilarity(a.title, b.title) < 0.96) {
    return true;
  }
  return false;
}

function sameDeviceIdentity(a: SchedEvent, b: SchedEvent): boolean {
  if (a.extId && b.extId && a.extId === b.extId) return true;
  const aIds = new Set(Object.values(a.deviceSyncIds || {}));
  for (const id of Object.values(b.deviceSyncIds || {})) if (aIds.has(id)) return true;
  return false;
}

/** Does this event carry its own link to a native calendar entry? */
function hasOwnDeviceIdentity(e: SchedEvent): boolean {
  return !!e.extId || Object.keys(e.deviceSyncIds || {}).length > 0;
}

function isDeviceMirror(e: SchedEvent): boolean {
  return e.origin === "device" || e.importLabel === "Device calendar";
}

function isUserAuthoredStandaloneReminder(e: SchedEvent): boolean {
  return !!e.reminder && isHandAuthored(e);
}

/** A record the user created by hand: no device-calendar provenance and no machine origin
 *  (import job, import batch label, course, or course-item generation). Two of these must
 *  never be fuzzy-collapsed — that silently deletes a real, distinct task/event the user
 *  added (e.g. two "Take medication" reminders, or "Lunch" then "Lunch with Sam"). */
function isHandAuthored(e: SchedEvent): boolean {
  return !isDeviceMirror(e) &&
    !e.sharedPlanId &&
    !e.sourceProposalId &&
    !e.importJobId &&
    !e.importLabel &&
    !e.courseId &&
    !e.courseItemId &&
    !e.sourceId &&
    !e.seriesKey;
}

function isLikelyAllDayTimedCalendarTwin(a: SchedEvent, b: SchedEvent, titleScore: number): boolean {
  const aAllDay = isFullDayShape(a);
  const bAllDay = isFullDayShape(b);
  if (aAllDay === bAllDay) return false;
  if (titleScore < 0.9) return false;
  if (!isDeviceMirror(a) && !isDeviceMirror(b)) return false;
  const timed = aAllDay ? b : a;
  if (timed.reminder) return false;
  // Many device calendars emit both an all-day card and a short timed reminder for
  // the same thing (statements, recycling, birthdays). Treat the reminder as a
  // mirror twin so it does not become a fake scheduled conflict.
  return durationMin(timed) <= 3 * 60;
}

export function isDuplicateLikeEvent(a: SchedEvent, b: SchedEvent): boolean {
  if (!a || !b || a.id === b.id) return false;
  if (a.combinationSource || b.combinationSource) return false;
  if (a.sharedPlanId && b.sharedPlanId && a.sharedPlanId === b.sharedPlanId) return true;
  if (sameDeviceIdentity(a, b)) {
    // A dirty native mirror may contain user edits that are not present on the
    // canonical event. Keep it separate until calendar reconciliation can protect
    // those edits; silently merging it here would erase the work before review.
    if ((a.deviceDirty && isDeviceMirror(a)) || (b.deviceDirty && isDeviceMirror(b))) return false;
    return true;
  }
  if (a.calendarKeepSeparate || b.calendarKeepSeparate) return false;
  // Two events that EACH link to a (different) native calendar entry are distinct entries the
  // device itself holds separately — never collapse them. Merging drops one native id, so the
  // next pull re-adds it and the dedupe merges again: the merge↔split oscillation. (A true twin
  // already returned above via sameDeviceIdentity.) This does NOT affect adopting a fresh device
  // read against a local event — the freshly-read side carries no stored device id yet.
  if (hasOwnDeviceIdentity(a) && hasOwnDeviceIdentity(b)) return false;
  if (a.date !== b.date) return false;
  if (hasDifferentCourseIdentity(a, b)) return false;

  // Both sides typed by hand: NEVER auto-merge them. Two hand-created records that happen to
  // share a title/time are routinely distinct and intentional (two "Take medication" reminders,
  // two "Project Alpha" work blocks, "Lunch" then "Lunch with Sam"). Collapsing them silently
  // deletes one on the next cloud push, pull, or app restart (each runs repairEventCollection) —
  // the reported "task disappears depending on which device I'm on" bug. A visible duplicate the
  // user can delete is strictly safer than silent loss. Imported / course / device-calendar
  // events still fuzzy-dedupe below so re-imports and calendar adoption keep collapsing.
  if (isHandAuthored(a) && isHandAuthored(b)) return false;

  const titleScore = eventTitleSimilarity(a.title, b.title);
  if (titleScore < 0.82) return false;

  const aAllDay = isFullDayShape(a);
  const bAllDay = isFullDayShape(b);
  if (aAllDay || bAllDay) {
    if (aAllDay && bAllDay) return titleScore >= 0.82;
    return isLikelyAllDayTimedCalendarTwin(a, b, titleScore);
  }

  if (a.reminder || b.reminder) {
    if (isUserAuthoredStandaloneReminder(a) && isUserAuthoredStandaloneReminder(b)) return false;
    return !!a.reminder === !!b.reminder && Math.abs(minOf(a.start) - minOf(b.start)) <= 15 && titleScore >= 0.9;
  }

  const aDur = durationMin(a);
  const bDur = durationMin(b);
  if (aDur <= 0 || bDur <= 0) return false;
  const startDiff = Math.abs(minOf(a.start) - minOf(b.start));
  const endDiff = Math.abs(minOf(a.end) - minOf(b.end));
  const overlapRatio = overlapMin(a, b) / Math.max(1, Math.min(aDur, bDur));

  if (startDiff <= 5 && endDiff <= 5) return titleScore >= 0.82;
  if (startDiff <= 15 && endDiff <= 30 && overlapRatio >= 0.75) return titleScore >= 0.86;
  if (titleScore >= 0.96 && startDiff <= 30 && overlapRatio >= 0.65) return true;
  return titleScore >= 0.9 && overlapRatio >= 0.86;
}

/**
 * View-only duplicate confidence used when rendering the combined Fasti + shared
 * calendar. This is deliberately more willing to hide a second card than
 * `isDuplicateLikeEvent`, which is also used by destructive storage repair.
 *
 * The records are never deleted or rewritten here. A pair is hidden only when the
 * date, event kind, title and clock overlap make it highly likely to be one item;
 * two distinct native calendar links and explicit "keep separate" choices always
 * remain visible.
 */
export function isHighConfidenceDuplicate(a: SchedEvent, b: SchedEvent): boolean {
  if (!a || !b || a.id === b.id) return false;
  // A user-authored combine is an explicit display choice; do not silently
  // collapse either source through the automatic duplicate view filter.
  if ((a.combinationMemberships || []).some((left) =>
    (b.combinationMemberships || []).some((right) =>
      left.groupId === right.groupId && (!left.date || !right.date || left.date === right.date)))) return false;
  if (a.combinationSource || b.combinationSource || a.combinedSources?.length || b.combinedSources?.length) return false;
  if (a.calendarKeepSeparate || b.calendarKeepSeparate) return false;
  if (a.date !== b.date || !!a.reminder !== !!b.reminder) return false;
  if (hasDifferentCourseIdentity(a, b)) return false;
  if (a.courseId && b.courseId && a.courseId !== b.courseId) return false;
  if (a.courseItemId && b.courseItemId && a.courseItemId !== b.courseItemId) return false;
  if (a.seriesKey && b.seriesKey && a.seriesKey !== b.seriesKey) return false;
  if (a.courseSection && b.courseSection && a.courseSection !== b.courseSection) return false;
  if (sameDeviceIdentity(a, b)) return !(a.deviceDirty || b.deviceDirty);
  // Two different native links are two real calendar records. Hiding one would
  // make the next calendar pull bring it back, which is the merge/split oscillation
  // the storage-level matcher intentionally avoids.
  if (hasOwnDeviceIdentity(a) && hasOwnDeviceIdentity(b)) return false;

  const titleScore = eventTitleSimilarity(a.title, b.title);
  if (titleScore < 0.84) return false;
  const startDiff = Math.abs(minOf(a.start) - minOf(b.start));

  if (a.reminder) return startDiff <= 15;
  const aAllDay = isFullDayShape(a);
  const bAllDay = isFullDayShape(b);
  if (aAllDay || bAllDay) return aAllDay && bAllDay;

  const aDur = durationMin(a);
  const bDur = durationMin(b);
  if (aDur <= 0 || bDur <= 0) return false;
  const endDiff = Math.abs(minOf(a.end) - minOf(b.end));
  const overlapRatio = overlapMin(a, b) / Math.max(1, Math.min(aDur, bDur));
  // Exact/near-exact titles can tolerate a larger calendar rounding drift. More
  // general matches need the tighter 15–30 minute and 75% overlap guard.
  if (titleScore >= 0.96) return startDiff <= 30 && endDiff <= 30 && overlapRatio >= 0.65;
  return startDiff <= 20 && endDiff <= 30 && overlapRatio >= 0.75;
}

/**
 * Match a native calendar mirror to the canonical Fasti event it represents, even when
 * both records still carry links from different devices.  `isDuplicateLikeEvent` deliberately
 * refuses that case: two linked records may be two real native entries.
 * Callers must separately verify native identities and uniqueness against a live device read.
 * This is only a content candidate, never permission to delete or merge a record.
 *
 * This helper is intentionally one-way: at least one side must be marked as a device mirror.
 * Two hand-authored events, or two independent native calendar entries, can therefore never
 * be collapsed by this rule.
 */
export function isCrossDeviceCalendarTwin(a: SchedEvent, b: SchedEvent): boolean {
  if (!a || !b || a.id === b.id) return false;
  if (a.calendarKeepSeparate || b.calendarKeepSeparate) return false;
  const aDevice = isDeviceMirror(a);
  const bDevice = isDeviceMirror(b);
  if (aDevice === bDevice) return false;
  if (a.date !== b.date || hasDifferentCourseIdentity(a, b)) return false;

  const titleScore = eventTitleSimilarity(a.title, b.title);
  if (titleScore < 0.86) return false;

  const aAllDay = isFullDayShape(a);
  const bAllDay = isFullDayShape(b);
  if (aAllDay || bAllDay) {
    if (aAllDay && bAllDay) return true;
    return isLikelyAllDayTimedCalendarTwin(a, b, titleScore);
  }
  if (a.reminder || b.reminder) {
    return !!a.reminder === !!b.reminder
      && Math.abs(minOf(a.start) - minOf(b.start)) <= 15
      && titleScore >= 0.9;
  }

  const aDur = durationMin(a);
  const bDur = durationMin(b);
  if (aDur <= 0 || bDur <= 0) return false;
  const startDiff = Math.abs(minOf(a.start) - minOf(b.start));
  const endDiff = Math.abs(minOf(a.end) - minOf(b.end));
  const overlapRatio = overlapMin(a, b) / Math.max(1, Math.min(aDur, bDur));
  return startDiff <= 15 && endDiff <= 30 && overlapRatio >= 0.75;
}

function eventQuality(e: SchedEvent, originalIndex: number): number {
  let score = 1000 - originalIndex / 1000;
  if (!e.cancelled) score += 30;
  if (e.origin !== "device") score += 24;
  if (e.deviceDirty) score += 10;
  if (e.recurrence && e.recurrence !== "none") score += 12;
  if (e.courseId) score += 7;
  if (e.courseItemId) score += 5;
  if (e.seriesKey) score += 5;
  if (e.importJobId) score += 3;
  if (e.location?.trim()) score += 3;
  if (e.notes?.trim()) score += 3;
  if (e.tasks?.length) score += Math.min(5, e.tasks.length);
  if (e.title.includes("...")) score -= 8;
  score += Math.min(6, normalizeEventTitleForMatch(e.title).length / 12);
  return score;
}

function choosePrimary(a: SchedEvent, b: SchedEvent): SchedEvent {
  if ((a.calendarEditedAt || 0) !== (b.calendarEditedAt || 0)) return (a.calendarEditedAt || 0) > (b.calendarEditedAt || 0) ? a : b;
  const qa = eventQuality(a, 0);
  const qb = eventQuality(b, 1);
  if (Math.abs(qa - qb) > 0.01) return qa >= qb ? a : b;
  return a.id <= b.id ? a : b;
}

function betterTitle(primary: SchedEvent, secondary: SchedEvent): string {
  const p = primary.title.trim();
  const s = secondary.title.trim();
  if (!p) return s || "Untitled";
  if (!s) return p;
  const P = normalizeEventTitleForMatch(p);
  const S = normalizeEventTitleForMatch(s);
  if (P && S && P !== S) {
    if (S.includes(P) && s.length > p.length && !s.includes("...")) return s;
    if (P.includes(S) && p.length > s.length && !p.includes("...")) return p;
  }
  if (p.includes("...") && !s.includes("...")) return s;
  if (s.includes("...") && !p.includes("...")) return p;
  return p.length >= s.length ? p : s;
}

function mergeText(a?: string, b?: string): string | undefined {
  const A = (a || "").trim();
  const B = (b || "").trim();
  if (!A) return B || undefined;
  if (!B) return A;
  if (normalizeEventTitleForMatch(A) === normalizeEventTitleForMatch(B)) return A;
  return `${A}\n\n${B}`;
}

function mergeTasks(a?: SchedEvent["tasks"], b?: SchedEvent["tasks"]): SchedEvent["tasks"] | undefined {
  const byText = new Map<string, NonNullable<SchedEvent["tasks"]>[number]>();
  for (const task of [...(a || []), ...(b || [])]) {
    const key = normalizeEventTitleForMatch(task.text);
    if (!key) continue;
    const existing = byText.get(key);
    byText.set(key, existing ? { ...existing, done: existing.done || task.done } : task);
  }
  const tasks = [...byText.values()];
  return tasks.length ? tasks : undefined;
}

function uniqueStrings(a?: string[], b?: string[]): string[] | undefined {
  const values = [...new Set([...(a || []), ...(b || [])].filter(Boolean))];
  return values.length ? values : undefined;
}

function pickImportLabel(primary: SchedEvent, secondary: SchedEvent): string | undefined {
  const p = primary.importLabel;
  const s = secondary.importLabel;
  if (p && p !== "Device calendar") return p;
  if (s && s !== "Device calendar") return s;
  return primary.origin === "device" && secondary.origin === "device" ? p || s : undefined;
}

function pickTimeOwner(primary: SchedEvent, secondary: SchedEvent): SchedEvent {
  if (primary.origin !== "device" && secondary.origin === "device") return primary;
  if (secondary.origin !== "device" && primary.origin === "device" && !primary.deviceDirty) return secondary;
  return primary;
}

export function mergeDuplicateEventPair(a: SchedEvent, b: SchedEvent): { event: SchedEvent; keptId: string; removedId: string } {
  const primary = choosePrimary(a, b);
  const secondary = primary.id === a.id ? b : a;
  const hasNewerRevision = (primary.calendarEditedAt || 0) > (secondary.calendarEditedAt || 0);
  const timeOwner = hasNewerRevision ? primary : pickTimeOwner(primary, secondary);
  const allDay = hasNewerRevision ? isFullDayShape(primary) : isFullDayShape(primary) || isFullDayShape(secondary);
  const mergedSyncIds = { ...(secondary.deviceSyncIds || {}), ...(primary.deviceSyncIds || {}) };
  if (primary.recurrence && primary.recurrence !== "none" && secondary.extId && secondary.date) mergedSyncIds[secondary.date] = mergedSyncIds[secondary.date] || secondary.extId;
  if (secondary.recurrence && secondary.recurrence !== "none" && primary.extId && primary.date) mergedSyncIds[primary.date] = mergedSyncIds[primary.date] || primary.extId;
  const hasSyncIds = Object.keys(mergedSyncIds).length > 0;

  const event: SchedEvent = {
    ...secondary,
    ...primary,
    title: hasNewerRevision ? primary.title : betterTitle(primary, secondary),
    calendarEditedAt: primary.calendarEditedAt,
    calendarIdentityHistory: [...new Map([...(secondary.calendarIdentityHistory || []), ...(primary.calendarIdentityHistory || [])].map((version) => [JSON.stringify(version), version])).values()].slice(-32),
    category: primary.category || secondary.category || "other",
    date: primary.date || secondary.date,
    start: allDay ? "00:00" : timeOwner.start,
    end: allDay ? "23:59" : timeOwner.end,
    allDay,
    reminder: allDay ? false : hasNewerRevision ? !!primary.reminder : !!(primary.reminder || secondary.reminder),
    origin: primary.origin === "device" && secondary.origin === "device" ? "device" : undefined,
    extId: primary.recurrence && primary.recurrence !== "none" ? undefined : primary.extId || secondary.extId,
    deviceSyncIds: hasSyncIds ? mergedSyncIds : undefined,
    deviceDirty: !!(primary.deviceDirty || secondary.deviceDirty) || undefined,
    deviceDeletePending: !!(primary.deviceDeletePending || secondary.deviceDeletePending) || undefined,
    deviceLocalEditAt: Math.max(primary.deviceLocalEditAt || 0, secondary.deviceLocalEditAt || 0) || undefined,
    deviceLocalRevision: Math.max(primary.deviceLocalRevision || 0, secondary.deviceLocalRevision || 0) || undefined,
    deviceRemoteModifiedAt: Math.max(primary.deviceRemoteModifiedAt || 0, secondary.deviceRemoteModifiedAt || 0) || undefined,
    deviceSyncBaseline: primary.deviceSyncBaseline || secondary.deviceSyncBaseline,
    deviceObservedContent: { ...secondary.deviceObservedContent, ...primary.deviceObservedContent },
    cancelled: !!primary.cancelled && !!secondary.cancelled,
    done: !!primary.done || !!secondary.done || undefined,
    doneDates: uniqueStrings(primary.doneDates, secondary.doneDates),
    undoneDates: uniqueStrings(primary.undoneDates, secondary.undoneDates),
    exDates: uniqueStrings(primary.exDates, secondary.exDates),
    tasks: mergeTasks(primary.tasks, secondary.tasks),
    location: hasNewerRevision ? primary.location : primary.location?.trim() || secondary.location?.trim() || undefined,
    room: hasNewerRevision ? primary.room : primary.room?.trim() || secondary.room?.trim() || undefined,
    notes: hasNewerRevision ? primary.notes : mergeText(primary.notes, secondary.notes),
    importLabel: pickImportLabel(primary, secondary),
    importJobId: primary.importJobId || secondary.importJobId,
    importCategory: primary.importCategory || secondary.importCategory,
    courseId: primary.courseId || secondary.courseId,
    courseItemId: primary.courseItemId || secondary.courseItemId,
    sourceId: primary.sourceId || secondary.sourceId,
    courseComponent: primary.courseComponent || secondary.courseComponent,
    courseSection: primary.courseSection || secondary.courseSection,
    seriesKey: primary.seriesKey || secondary.seriesKey,
    sharedPlanId: primary.sharedPlanId || secondary.sharedPlanId,
    sourceProposalId: primary.sourceProposalId || secondary.sourceProposalId,
  };

  return { event, keptId: primary.id, removedId: secondary.id };
}
