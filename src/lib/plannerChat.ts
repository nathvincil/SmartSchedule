import { peopleHubApi, refreshPeopleHubAuthToken } from "./peopleHub";
import { todayISO } from "./date";
import { useStore } from "./store";
import {
  plannerActionDraft,
  plannerActionEvent,
  plannerActionExactEventMatch,
  plannerActionTarget,
  plannerActionsToEventChanges,
  type PlannerEventAction,
} from "./plannerEventActions";
import { sharedPlanIdForPlannerMessage } from "./sharedEventIdentity";
import type { ChangeSet, EventChange, SchedEvent, SocialChatMessage } from "./types";

export type PlannerChatSelfActionStatus = "pending" | "accepted" | "declined" | "reverted";

export type PlannerChatSelfAction = PlannerEventAction & {
  /** Rich, validated event state returned only to the requesting client. It is
   * deliberately not persisted into the shared chat card, where notes/tasks/location
   * could disclose private calendar details to the other person. */
  event?: Partial<SchedEvent>;
  title?: string;
  category?: string;
  date?: string;
  start?: string;
  end?: string;
  status?: PlannerChatSelfActionStatus;
};

type PlannerChatEventContext = Pick<SchedEvent,
  "id" | "title" | "category" | "date" | "start" | "end" | "allDay" | "reminder" | "endDate"
  | "location" | "room" | "notes" | "recurrence" | "recurrenceEnd" | "recurrenceStepDays"
  | "reminderLeadMinutes" | "priority" | "tags" | "tasks" | "done" | "cancelled"
  | "commuteMethod" | "color" | "exDates" | "doneDates" | "undoneDates"
  | "payRate" | "commission" | "actualPayReceived" | "workProfileId"
> & {
  hasPhoto: boolean;
  linkedCourse: boolean;
  linkedCourseItem: boolean;
};

/** The planner's action context is intentionally rich but bounded. Availability
 * uses this separate minimal shape so a long local calendar cannot be truncated
 * before free/busy calculation, while titles/notes never leave the device just
 * to answer a time question. */
type PlannerAvailabilityEvent = Pick<SchedEvent,
  "id" | "date" | "start" | "end" | "allDay" | "reminder" | "cancelled" | "endDate"
  | "recurrence" | "recurrenceEnd" | "recurrenceStepDays" | "exDates" | "rotationCycleId" | "rotationDayIndex"
>;

export type PlannerChatResult = {
  reply: string;
  message: SocialChatMessage;
  proposals: Array<{ id: string }>;
  skipped: Array<{ shareId: string; eventId: string; error: string }>;
  selfActions: PlannerChatSelfAction[];
  selfActionChangeSet?: ChangeSet;
  requesterIsMaster?: boolean;
};

export function plannerSelfActionsWithSharedPlanIdentity(
  actions: PlannerChatSelfAction[],
  messageId: string,
): PlannerChatSelfAction[] {
  return actions.map((action) => {
    if (action.kind !== "create") return action;
    const event = plannerActionEvent(action);
    const sharedPlanId = event.sharedPlanId || sharedPlanIdForPlannerMessage(messageId, event);
    return { ...action, event: { ...(action.event || {}), sharedPlanId } };
  });
}

/** Pro-only: ask the planner to coordinate shared calendars inside a chat (DM or
 *  group). Anything touching someone else's calendar comes back as a confirm-gated
 *  proposal — nothing is written there until they accept. Changes to the asker's
 *  own calendar apply immediately on this device, the same trust model as the
 *  regular Planner tab, and are idempotent if the card is replayed. */
export const PLANNER_CHAT_CLIENT_TIMEOUT_MS = 60_000;

export async function runChatPlanner(chatId: string, message: string, lang?: string): Promise<PlannerChatResult> {
  const state = useStore.getState();
  const myEvents = state.events.map(plannerChatEventContext);
  const availabilityEvents: PlannerAvailabilityEvent[] = state.events.map((event) => ({
    id: event.id,
    date: event.date,
    start: event.start,
    end: event.end,
    allDay: !!event.allDay,
    reminder: !!event.reminder,
    cancelled: !!event.cancelled,
    ...(event.endDate ? { endDate: event.endDate } : {}),
    recurrence: event.recurrence || "none",
    ...(event.recurrenceEnd ? { recurrenceEnd: event.recurrenceEnd } : {}),
    ...(event.recurrenceStepDays ? { recurrenceStepDays: event.recurrenceStepDays } : {}),
    ...(event.exDates?.length ? { exDates: event.exDates.slice(0, 120) } : {}),
    ...(event.rotationCycleId ? { rotationCycleId: event.rotationCycleId } : {}),
    ...(Number.isInteger(event.rotationDayIndex) ? { rotationDayIndex: event.rotationDayIndex } : {}),
  }));
  const request = () => peopleHubApi<{ ok: true } & PlannerChatResult>("/api/chat/planner", {
    method: "POST",
    body: JSON.stringify({
      chatId,
      message,
      today: todayISO(),
      lang,
      myEvents,
      availabilityEvents,
      rotationCycles: state.rotationCycles,
      breaks: state.breaks,
    }),
  }, PLANNER_CHAT_CLIENT_TIMEOUT_MS);
  let res: { ok: true } & PlannerChatResult;
  try {
    res = await request();
  } catch (error: any) {
    // A Pro claim can have been granted after the mobile WebView cached its
    // Firebase ID token. Refresh once before surfacing a genuine upgrade state.
    if (error?.code !== "upgrade_required" || !(await refreshPeopleHubAuthToken())) throw error;
    res = await request();
  }
  const byId = new Map(myEvents.map((event) => [event.id, event]));
  const responseActions = plannerSelfActionsWithSharedPlanIdentity(res.selfActions || [], res.message.id);
  const selfActions = responseActions.map((action) => {
    const status: PlannerChatSelfActionStatus = action.status === "pending"
      ? "pending"
      : action.status === "declined"
        ? "declined"
        : "accepted";
    const existing = action.eventId ? byId.get(action.eventId) : undefined;
    if (!existing) return { ...action, status };
    return {
      ...action,
      status,
      event: { ...existing, ...(action.event || {}) },
      title: action.title || action.event?.title || existing.title,
      category: action.category || action.event?.category || existing.category,
      date: action.date || action.event?.date || existing.date,
      start: action.start || action.event?.start || existing.start,
      end: action.end || action.event?.end || existing.end,
    };
  });
  const accepted = selfActions.filter((action) => action.status === "accepted");
  const applied = accepted.length ? acceptPlannerChatSelfActions(accepted, "Planner chat request") : null;
  return {
    reply: res.reply,
    message: res.message,
    proposals: res.proposals || [],
    skipped: res.skipped || [],
    selfActions,
    ...(res.requesterIsMaster ? { requesterIsMaster: true } : {}),
    ...(applied?.changeSet ? { selfActionChangeSet: applied.changeSet } : {}),
  };
}

/** A bounded, planner-safe own-calendar shape. It carries every user-facing
 * editable field except photos and sync/provenance bookkeeping, which keeps chat
 * planning powerful without uploading media or device identifiers to the API. */
function plannerChatEventContext(event: SchedEvent): PlannerChatEventContext {
  return {
    id: event.id,
    title: event.title,
    category: event.category,
    date: event.date,
    start: event.start,
    end: event.end,
    allDay: !!event.allDay,
    reminder: !!event.reminder,
    ...(event.endDate ? { endDate: event.endDate } : {}),
    location: event.location || "",
    room: event.room || "",
    notes: event.notes || "",
    recurrence: event.recurrence || "none",
    recurrenceEnd: event.recurrenceEnd || "",
    recurrenceStepDays: event.recurrenceStepDays || undefined,
    reminderLeadMinutes: event.reminderLeadMinutes ?? undefined,
    priority: event.priority || "normal",
    tags: (event.tags || []).slice(0, 20),
    tasks: (event.tasks || []).slice(0, 20).map((task) => ({
      ...task,
      subtasks: task.subtasks?.map((subtask) => ({ ...subtask, subtasks: undefined })).slice(0, 20),
    })),
    done: !!event.done,
    cancelled: !!event.cancelled,
    ...(event.commuteMethod ? { commuteMethod: event.commuteMethod } : {}),
    color: event.color || "",
    exDates: (event.exDates || []).slice(0, 120),
    doneDates: (event.doneDates || []).slice(0, 120),
    undoneDates: (event.undoneDates || []).slice(0, 120),
    payRate: event.payRate,
    commission: event.commission,
    actualPayReceived: event.actualPayReceived,
    workProfileId: event.workProfileId || "",
    hasPhoto: !!event.image,
    linkedCourse: !!event.courseId,
    linkedCourseItem: !!event.courseItemId,
  };
}

export type PlannerSelfActionDecisionResult = {
  changed: boolean;
  changeSet?: ChangeSet;
  skipped: number;
};

/** Accepts pending own-calendar planner actions. Idempotent for retroactive cards:
 *  create skips if an identical event already exists, delete skips if already gone. */
export function acceptPlannerChatSelfActions(actions: PlannerChatSelfAction[], label = "Planner chat change"): PlannerSelfActionDecisionResult {
  const state = useStore.getState();
  const { changes, skipped } = plannerActionsToEventChanges(actions, state.events);
  if (!changes.length) return { changed: false, skipped };
  const changeSet = state.applyChanges(changes, label);
  return { changed: true, changeSet, skipped };
}

/** Declines pending own-calendar planner actions. For old cards that were already
 *  auto-applied, safely undo only exact, high-confidence matches. */
export function declinePlannerChatSelfActions(actions: PlannerChatSelfAction[], label = "Declined planner chat change"): PlannerSelfActionDecisionResult {
  const state = useStore.getState();
  const events = state.events;
  const changes: EventChange[] = [];
  let skipped = 0;
  for (const action of actions) {
    const legacyAlreadyApplied = !action.status;
    if (!legacyAlreadyApplied) continue;
    if (action.kind === "create") {
      const target = plannerActionTarget(action, events);
      if (target) changes.push({ type: "delete", id: target.id });
    } else if (action.kind === "delete") {
      const stillExists = plannerActionTarget(action, events);
      if (stillExists) continue;
      const snapshot = plannerActionDraft(action);
      if (!snapshot) { skipped += 1; continue; }
      const { id: _id, ...event } = snapshot;
      if (!events.some((existing) => plannerActionExactEventMatch(action, existing))) changes.push({ type: "add", event });
    } else {
      skipped += 1;
    }
  }
  if (!changes.length) return { changed: false, skipped };
  const changeSet = state.applyChanges(changes, label);
  return { changed: true, changeSet, skipped };
}
