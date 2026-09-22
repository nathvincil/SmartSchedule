import { sanitizeEventDraft } from "./eventSanitize";
import { minutes } from "./date";
import type { ChangeSet, EventChange, SchedEvent } from "./types";

/**
 * The planner speaks one event-action language everywhere in the app. The base
 * Planner turns its server response into EventChanges directly; chat uses this
 * adapter before it reaches that same EventChange/ChangeSet pipeline. Keeping
 * this boundary pure makes previews, matching, and idempotency identical in
 * both places without coupling the social UI to the store.
 */
export type PlannerEventAction = {
  kind: "create" | "edit" | "delete";
  eventId?: string;
  event?: Partial<SchedEvent>;
  // Kept for backwards-compatible planner cards created before event was added.
  title?: string;
  category?: string;
  date?: string;
  start?: string;
  end?: string;
};

const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Device sync, identity, and sharing provenance belong to their respective
// engines. A planner can never overwrite them through either the base or chat
// surface. Other fields deliberately pass through so a server-side planner
// enhancement can be previewed and stored without creating a second action API.
const PLANNER_ACTION_FORBIDDEN_FIELDS = new Set([
  "id", "extId", "deviceSyncIds", "deviceDirty", "deviceDeletePending",
  "deviceLocalEditAt", "deviceLocalRevision", "deviceRemoteModifiedAt",
  "deviceSyncBaseline", "deviceObservedContent", "calendarKeepSeparate", "importBaseline", "importLatestJobId", "importRevisionHistory", "combinationSource", "combinationNativeSource", "combinationMemberships", "combinedSources", "combinedGroupIds", "origin", "importJobId", "seriesKey", "confidence",
  "shareId", "shareOwnerUid", "shareOwnerName", "shareOwnerHandle",
  "shareSourceUid", "shareSourceEventId", "shareRev", "sharePermissions",
  "sourceProposalId",
]);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function same(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return Object.is(a, b);
  }
}

function cloneEvent(event: SchedEvent): SchedEvent {
  return {
    ...event,
    ...(event.tags ? { tags: [...event.tags] } : {}),
    ...(event.tasks ? { tasks: event.tasks.map((task) => ({
      ...task,
      ...(task.subtasks ? { subtasks: task.subtasks.map((subtask) => ({ ...subtask })) } : {}),
    })) } : {}),
    ...(event.exDates ? { exDates: [...event.exDates] } : {}),
    ...(event.doneDates ? { doneDates: [...event.doneDates] } : {}),
    ...(event.undoneDates ? { undoneDates: [...event.undoneDates] } : {}),
    ...(event.deviceSyncIds ? { deviceSyncIds: { ...event.deviceSyncIds } } : {}),
  };
}

/** Return the safe, user-facing desired event state represented by an action. */
export function plannerActionEvent(action: PlannerEventAction): Partial<SchedEvent> {
  const desired: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record(action.event))) {
    if (PROTO_KEYS.has(key) || PLANNER_ACTION_FORBIDDEN_FIELDS.has(key)) continue;
    desired[key] = value;
  }
  // Legacy fields intentionally win over event, matching historical cards.
  if (typeof action.title === "string" && action.title.trim()) desired.title = action.title.trim();
  if (typeof action.category === "string" && action.category.trim()) desired.category = action.category.trim();
  if (typeof action.date === "string" && action.date.trim()) desired.date = action.date.trim();
  if (typeof action.start === "string" && action.start.trim()) desired.start = action.start.trim();
  if (typeof action.end === "string" && action.end.trim()) desired.end = action.end.trim();
  return desired as Partial<SchedEvent>;
}

/** Turn a create action into exactly the event shape the store will persist. */
export function plannerActionDraft(action: PlannerEventAction, id?: string): SchedEvent | null {
  const desired = plannerActionEvent(action);
  const title = typeof desired.title === "string" ? desired.title.trim() : "";
  const date = typeof desired.date === "string" ? desired.date.trim() : "";
  const start = typeof desired.start === "string" ? desired.start.trim() : "";
  const end = typeof desired.end === "string" ? desired.end.trim() : "";
  if (!title || !date || !start || !end) return null;
  if (end <= start && !desired.allDay && !desired.reminder) {
    const duration = minutes(start, end);
    if (duration <= 0 || duration > 16 * 60) return null;
  }
  const draft = sanitizeEventDraft({ ...desired, title, date, start, end });
  return id ? { ...draft, id } : { ...draft, id: "" };
}

/** Return only the meaningful field changes for an existing event. */
export function plannerActionPatch(action: PlannerEventAction, target: SchedEvent): Partial<SchedEvent> {
  const desired = plannerActionEvent(action);
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(desired)) {
    if (!same(target[key as keyof SchedEvent], value)) patch[key] = value;
  }
  return patch as Partial<SchedEvent>;
}

/** High-confidence fallback matching makes old cards idempotent without ever
 * matching a merely similar event. Current actions should always have eventId. */
export function plannerActionExactEventMatch(action: PlannerEventAction, event: SchedEvent): boolean {
  const desired = plannerActionEvent(action);
  if (desired.sharedPlanId && event.sharedPlanId === desired.sharedPlanId) return true;
  return typeof desired.title === "string" && !!desired.title
    && typeof desired.date === "string" && !!desired.date
    && typeof desired.start === "string" && !!desired.start
    && typeof desired.end === "string" && !!desired.end
    && event.title === desired.title
    && event.date === desired.date
    && event.start === desired.start
    && event.end === desired.end
    && !!event.allDay === !!desired.allDay
    && !!event.reminder === !!desired.reminder
    && !event.cancelled;
}

export function plannerActionTarget(action: PlannerEventAction, events: SchedEvent[]): SchedEvent | undefined {
  if (action.eventId) {
    const byId = events.find((event) => event.id === action.eventId && !event.cancelled);
    if (byId) return byId;
  }
  return events.find((event) => plannerActionExactEventMatch(action, event));
}

export type PlannerActionChangesResult = {
  changes: EventChange[];
  skipped: number;
};

/** Convert actions to the same EventChange contract used by the base Planner.
 * A working copy gives a batch deterministic, ordered semantics and also makes
 * duplicate creates safe when an old chat card is replayed. */
export function plannerActionsToEventChanges(actions: PlannerEventAction[], events: SchedEvent[]): PlannerActionChangesResult {
  const changes: EventChange[] = [];
  let skipped = 0;
  let working = events.map(cloneEvent);
  for (const [index, action] of actions.entries()) {
    if (action.kind === "create") {
      const draft = plannerActionDraft(action, `planner_action_${index}`);
      if (!draft) { skipped += 1; continue; }
      if (working.some((event) => plannerActionExactEventMatch(action, event))) continue;
      const { id: _id, ...event } = draft;
      changes.push({ type: "add", event });
      working.push(draft);
      continue;
    }
    const target = plannerActionTarget(action, working);
    if (!target) {
      if (action.kind === "edit") skipped += 1;
      continue;
    }
    if (action.kind === "delete") {
      changes.push({ type: "delete", id: target.id });
      working = working.filter((event) => event.id !== target.id);
      continue;
    }
    const patch = plannerActionPatch(action, target);
    if (!Object.keys(patch).length) continue;
    changes.push({ type: "edit", id: target.id, patch });
    working = working.map((event) => event.id === target.id ? { ...event, ...patch } : event);
  }
  return { changes, skipped };
}

function previewKey(value: unknown): string {
  try {
    return JSON.stringify(value).replace(/[^a-z0-9]+/gi, "_").slice(0, 80) || "change";
  } catch {
    return "change";
  }
}

/** Build a non-mutating ChangeSet for a pending chat card. It intentionally
 * mirrors the store's snapshots so SchedulePreview is shared by base Planner,
 * chat Planner, proposal cards, undo, and restore. */
export function buildPlannerPreviewChangeSet(args: {
  events: SchedEvent[];
  actions: PlannerEventAction[];
  label: string;
  idSeed: string;
}): ChangeSet | null {
  if (!args.actions.length) return null;
  const beforeEvents = args.events.map(cloneEvent);
  let afterEvents = args.events.map(cloneEvent);
  const affected = new Set<string>();
  const before: SchedEvent[] = [];
  const addedIds: string[] = [];
  const touch = (date?: string) => { if (date) affected.add(date); };

  for (const [index, action] of args.actions.entries()) {
    if (action.kind === "create") {
      const id = `preview_${args.idSeed}_${index}`;
      const draft = plannerActionDraft(action, id);
      if (!draft || afterEvents.some((event) => plannerActionExactEventMatch(action, event))) continue;
      touch(draft.date);
      addedIds.push(id);
      afterEvents.push(draft);
      continue;
    }
    const target = plannerActionTarget(action, afterEvents);
    if (!target) continue;
    before.push(cloneEvent(target));
    touch(target.date);
    if (action.kind === "delete") {
      afterEvents = afterEvents.filter((event) => event.id !== target.id);
      continue;
    }
    const patch = plannerActionPatch(action, target);
    if (!Object.keys(patch).length) continue;
    if (typeof patch.date === "string") touch(patch.date);
    afterEvents = afterEvents.map((event) => event.id === target.id ? { ...event, ...patch } : event);
  }

  if (!affected.size) return null;
  const beforeByDate: Record<string, SchedEvent[]> = {};
  const afterByDate: Record<string, SchedEvent[]> = {};
  for (const date of affected) {
    beforeByDate[date] = beforeEvents.filter((event) => event.date === date).map(cloneEvent);
    afterByDate[date] = afterEvents.filter((event) => event.date === date).map(cloneEvent);
  }
  return {
    id: `preview_${args.idSeed}_${previewKey(args.actions)}`,
    ts: 0,
    label: args.label,
    affectedDates: [...affected].sort(),
    beforeByDate,
    afterByDate,
    before,
    addedIds,
  };
}

/** A proposal describes a remote calendar mutation, so its preview must remain
 * visible even when the viewer already has an identical local event. Excluding
 * that one local match only from the proposal snapshot keeps the normal write
 * path deduplicated while showing the exact proposed addition. */
export function buildPlannerProposalCreatePreviewChangeSet(args: {
  events: SchedEvent[];
  action: PlannerEventAction & { kind: "create" };
  label: string;
  idSeed: string;
}): ChangeSet | null {
  const previewEvents = args.events.filter((event) => !plannerActionExactEventMatch(args.action, event));
  return buildPlannerPreviewChangeSet({
    events: previewEvents,
    actions: [args.action],
    label: args.label,
    idSeed: args.idSeed,
  });
}

/** Adapt the base Planner's EventChange contract to the shared preview engine.
 * This is deliberately non-mutating and keeps its rendering behavior identical
 * to conversation Planner actions and share proposals. */
export function buildEventChangesPreviewChangeSet(args: {
  events: SchedEvent[];
  changes: EventChange[];
  label: string;
  idSeed: string;
}): ChangeSet | null {
  const actions: PlannerEventAction[] = args.changes.map((change) => {
    if (change.type === "add") return { kind: "create", event: change.event };
    if (change.type === "delete") return { kind: "delete", eventId: change.id };
    return { kind: "edit", eventId: change.id, event: change.patch };
  });
  return buildPlannerPreviewChangeSet({
    events: args.events,
    actions,
    label: args.label,
    idSeed: args.idSeed,
  });
}
