import assert from "node:assert/strict";
import { preservePlannerTaskIds, toEventChange } from "../src/lib/ai";
import { eventPreviewPairs, taskPreviewDelta } from "../src/lib/eventPreview";
import { appPreviewPairs } from "../src/lib/appPreview";
import { normalizePlannerCalendarChanges } from "../src/lib/plannerDateGuard";
import { acceptPlannerChatSelfActions } from "../src/lib/plannerChat";
import { extraEventDetails } from "../src/lib/eventDetailFields";
import {
  buildEventChangesPreviewChangeSet,
  buildPlannerPreviewChangeSet,
  buildPlannerProposalCreatePreviewChangeSet,
  plannerActionExactEventMatch,
  plannerActionsToEventChanges,
} from "../src/lib/plannerEventActions";
import type { EventChange, SchedEvent } from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");

const internalDetailProbe = {
  id: "internal-detail-probe",
  title: "Private identity test",
  category: "other",
  date: "2026-07-13",
  start: "12:00",
  end: "13:00",
  cancelled: false,
  exDates: ["2026-07-20"],
  sharedPlanId: "plan_private",
  sourceProposalId: "proposal_private",
  deviceRemoteModifiedAt: 1783886862381,
  serverVisibleLabel: "Useful detail",
} as SchedEvent & { serverVisibleLabel: string };
assert.deepEqual(
  extraEventDetails(internalDetailProbe),
  [{ label: "Server Visible Label", value: "Useful detail" }],
  "event details hide sync, collaboration, recurrence, and false-state plumbing while preserving useful server fields",
);

function mappedChange(raw: unknown): EventChange {
  const change = toEventChange(normalizePlannerCalendarChanges([raw as any])[0]);
  assert.ok(change, "raw Planner calendar output should map to an EventChange");
  return change;
}

storage.clear();
useStore.getState().reset();

const addChange = mappedChange({
  op: "add",
  event: {
    description: "Yoga session",
    start: "2026-07-04T08:00:00",
    end: "2026-07-04T09:00:00",
    category: "Fitness",
    location: "Studio A",
    notes: "Bring mat",
    reminderLeadMinutes: 15,
  },
});
const addSet = useStore.getState().applyChanges([addChange], "Calendar update");
assert.deepEqual(addSet.affectedDates, ["2026-07-04"], "preview should include the added event date");
assert.equal(addSet.beforeByDate["2026-07-04"].length, 0, "add preview should show an empty before state for that day");
assert.equal(addSet.afterByDate["2026-07-04"].length, 1, "add preview should show the new event after state");
const added = addSet.afterByDate["2026-07-04"][0];
assert.equal(added.title, "Yoga session");
assert.equal(added.category, "fitness");
assert.equal(added.date, "2026-07-04");
assert.equal(added.start, "08:00");
assert.equal(added.end, "09:00");
assert.equal(added.location, "Studio A");
assert.equal(added.notes, "Bring mat");
assert.equal(added.reminderLeadMinutes, 15);
assert.equal(useStore.getState().history[0].id, addSet.id, "chat preview history should keep the ChangeSet");

useStore.getState().undoChangeSet(addSet.id);
assert.equal(useStore.getState().history.find((set) => set.id === addSet.id)?.undone, true, "rewind should mark the preview reverted");
assert.equal(useStore.getState().events.some((event) => event.title === "Yoga session"), false, "rewind should remove the added event");
assert.equal(useStore.getState().redoChangeSet(addSet.id), true, "a freshly reverted add can be restored");
assert.equal(useStore.getState().history.find((set) => set.id === addSet.id)?.undone, false, "restore should clear the reverted state");
assert.equal(useStore.getState().events.some((event) => event.title === "Yoga session"), true, "restore should put the added event back");
useStore.getState().undoChangeSet(addSet.id);

const existingId = "event-1";
useStore.setState({
  events: [{
    id: existingId,
    title: "Study",
    category: "school",
    date: "2026-07-03",
    start: "14:00",
    end: "15:00",
    recurrence: "none",
    allDay: false,
    reminder: false,
  }],
  history: [],
});

const editChange = mappedChange({
  op: "edit",
  id: existingId,
  patch: {
    subject: "Study moved",
    start: "2026-07-04T10:00:00",
    end: "2026-07-04T11:30:00",
    location: "Library",
  },
});
const editSet = useStore.getState().applyChanges([editChange], "Calendar update");
assert.deepEqual(editSet.affectedDates, ["2026-07-03", "2026-07-04"], "move preview should include old and new dates");
assert.equal(editSet.beforeByDate["2026-07-03"][0].title, "Study", "preview should preserve the old event snapshot");
assert.equal(editSet.afterByDate["2026-07-04"][0].title, "Study moved", "preview should show the edited event on the new date");
assert.equal(editSet.afterByDate["2026-07-04"][0].start, "10:00");
assert.equal(editSet.afterByDate["2026-07-04"][0].end, "11:30");
useStore.getState().undoChangeSet(editSet.id);
const restored = useStore.getState().events.find((event) => event.id === existingId);
assert.equal(restored?.title, "Study");
assert.equal(restored?.date, "2026-07-03");
assert.equal(restored?.start, "14:00");
assert.equal(restored?.end, "15:00");
assert.equal(useStore.getState().redoChangeSet(editSet.id), true, "a freshly reverted edit can be restored");
const reapplied = useStore.getState().events.find((event) => event.id === existingId);
assert.equal(reapplied?.title, "Study moved");
assert.equal(reapplied?.date, "2026-07-04");
assert.equal(reapplied?.start, "10:00");

// Reapply is intentionally conservative: a later user edit wins over history.
useStore.getState().undoChangeSet(editSet.id);
useStore.getState().updateEvent(existingId, { title: "Study changed manually" });
assert.equal(useStore.getState().redoChangeSet(editSet.id), false, "restore refuses to overwrite a later manual edit");
assert.equal(useStore.getState().events.find((event) => event.id === existingId)?.title, "Study changed manually");

// A card must review the real field-level change, not collapse a rich edit into a
// vague line such as "Tasks updated". This mirrors an edit returned by the chat
// planner, which carries the complete allowed own-calendar event snapshot.
const richId = "event-rich";
const richBefore: SchedEvent = {
  id: richId,
  title: "BX286 review",
  category: "school",
  date: "2026-07-13",
  start: "10:45",
  end: "12:00",
  allDay: false,
  reminder: false,
  location: "Library",
  notes: "Read chapter 2",
  color: "#5b8cff",
  tasks: [
    { id: "outline", text: "Draft outline", done: false },
    { id: "slides", text: "Review slides", done: true },
  ],
  priority: "normal",
  tags: ["study"],
  reminderLeadMinutes: 15,
  recurrence: "weekly",
  recurrenceEnd: "2026-08-01",
  recurrenceStepDays: 7,
  doneDates: ["2026-07-06"],
  undoneDates: [],
  exDates: [],
  commuteMethod: "transit",
  payRate: 0,
  cancelled: false,
};
useStore.setState({ events: [richBefore], history: [] });
const richAction = acceptPlannerChatSelfActions([{
  kind: "edit",
  eventId: richId,
  event: {
    title: "BX286 final review",
    category: "project",
    date: "2026-07-14",
    start: "13:00",
    end: "15:30",
    allDay: true,
    reminder: true,
    location: "Union Station, Toronto",
    notes: "Bring the formula sheet",
    color: "#f59e0b",
    tasks: [
      { id: "outline", text: "Draft outline", done: true },
      { id: "slides", text: "Review final slides", done: true },
      { id: "practice", text: "Practice problems", done: false },
    ],
    done: true,
    cancelled: true,
    priority: "high",
    tags: ["exam", "final"],
    reminderLeadMinutes: 45,
    recurrence: "none",
    recurrenceEnd: undefined,
    recurrenceStepDays: undefined,
    doneDates: ["2026-07-06", "2026-07-13"],
    undoneDates: ["2026-07-20"],
    exDates: ["2026-07-27"],
    commuteMethod: "car",
    image: "data:image/png;base64,AA==",
    courseId: "course-bx286",
    courseItemId: "item-final",
    sourceId: "source-syllabus",
    importLabel: "BX286 syllabus",
    importCategory: "school",
    payRate: 28,
    commission: 12,
    actualPayReceived: 90,
    workProfileId: "job-campus",
  },
}], "Planner chat request");
assert.equal(richAction.changed, true, "rich chat action applies locally");
assert.ok(richAction.changeSet, "rich chat action records a reversible ChangeSet");
const richPair = eventPreviewPairs(richAction.changeSet!)[0];
assert.ok(richPair, "rich ChangeSet produces a focused preview pair");
const previewLabels = new Set(richPair.changes.map((change) => change.label));
for (const label of [
  "Name", "Date", "Start & end", "Type", "Category", "Color", "Location", "Notes", "Tasks",
  "Event status", "Priority", "Tags", "Event reminder", "Photo", "Repeats",
  "Repeat ends", "Repeat interval", "Skipped occurrences", "Completed occurrences", "Reopened occurrences",
  "Course", "Course item", "Course source", "Import source", "Import category", "Travel",
  "Hourly rate", "Commission", "Pay received", "Job profile",
]) assert.ok(previewLabels.has(label), `rich preview exposes ${label}`);
const cancellationPreview = buildPlannerPreviewChangeSet({
  events: [richBefore],
  actions: [{ kind: "edit", eventId: richId, event: { ...richBefore, cancelled: true, done: false } }],
  label: "Cancel event",
  idSeed: "cancellation",
});
const cancellationPair = cancellationPreview && eventPreviewPairs(cancellationPreview)[0];
assert.ok(cancellationPair?.changes.some((change) => change.label === "Cancellation"), "cancellation-only preview exposes Cancellation");
const taskDelta = taskPreviewDelta(richBefore.tasks, richPair.after?.tasks);
assert.equal(taskDelta.added[0]?.text, "Practice problems", "task preview names added tasks");
assert.equal(taskDelta.completed[0]?.text, "Draft outline", "task preview names completed tasks");
assert.equal(taskDelta.renamed[0]?.after.text, "Review final slides", "task preview names renamed tasks");

const regeneratedTaskIds = taskPreviewDelta(richBefore.tasks, [
  { id: "model-outline", text: "Draft outline", done: true },
  { id: "model-slides", text: "Review slides", done: true },
  { id: "model-check", text: "Final visual check", done: false },
]);
assert.equal(regeneratedTaskIds.completed.length, 1, "same-text task id churn still reports the real completion");
assert.equal(regeneratedTaskIds.added.length, 1, "same-text task id churn only reports the genuinely new task");
assert.equal(regeneratedTaskIds.removed.length, 0, "same-text task id churn does not invent removals");

const stabilizedTaskChange = preservePlannerTaskIds([{
  type: "edit",
  id: richId,
  patch: {
    tasks: [
      { id: "model-outline", text: "Draft outline", done: true },
      { id: "model-slides", text: "Review slides", done: true },
      { id: "model-check", text: "Final visual check", done: false },
    ],
  },
}], [richBefore])[0];
assert.equal(stabilizedTaskChange.type, "edit");
if (stabilizedTaskChange.type === "edit") {
  assert.deepEqual(stabilizedTaskChange.patch.tasks?.map((task) => task.id), ["outline", "slides", "model-check"]);
}
assert.equal(richPair.before?.title, "BX286 review", "preview retains the exact before snapshot");
assert.equal(richPair.after?.location, "Union Station, Toronto", "preview retains the exact after snapshot");

// The base Planner and planner-in-chat must translate an action identically. A
// pending chat card is only a non-mutating ChangeSet preview of the exact same
// EventChange that will be persisted after acceptance. Unknown future fields
// are deliberately kept (without ever accepting sync identity fields), so the
// server can safely grow planner vocabulary without a second client action API.
const parityAction = {
  kind: "edit" as const,
  eventId: richId,
  event: {
    ...richBefore,
    title: "BX286 final review",
    location: "Union Station, Toronto",
    tasks: [
      { id: "outline", text: "Draft outline", done: true },
      { id: "practice", text: "Practice problems", done: false },
    ],
    focusMode: "deep-work",
    extId: "must-not-change-device-link",
  } as Partial<SchedEvent>,
};
const parityChanges = plannerActionsToEventChanges([parityAction], [richBefore]).changes;
assert.equal(parityChanges.length, 1, "shared action contract emits one real calendar edit");
assert.equal(parityChanges[0].type, "edit");
if (parityChanges[0].type === "edit") {
  assert.equal((parityChanges[0].patch as any).focusMode, "deep-work", "future server-defined fields survive the shared contract");
  assert.equal("extId" in parityChanges[0].patch, false, "planner cannot overwrite device-sync identity");
  const basePlannerChange = toEventChange({ op: "edit", id: richId, patch: parityAction.event });
  assert.ok(basePlannerChange && basePlannerChange.type === "edit", "base Planner accepts the same rich patch");
  if (basePlannerChange?.type === "edit") {
    assert.deepEqual(
      { ...richBefore, ...parityChanges[0].patch },
      { ...richBefore, ...basePlannerChange.patch },
      "base Planner and planner-in-chat persist the identical safe event state",
    );
  }
}
const pendingParityPreview = buildPlannerPreviewChangeSet({
  events: [richBefore],
  actions: [parityAction],
  label: "Calendar update",
  idSeed: "parity",
});
assert.ok(pendingParityPreview, "the identical action produces a pending chat preview");
const pendingPair = eventPreviewPairs(pendingParityPreview!)[0];
assert.ok(pendingPair, "pending chat card produces the same focused event preview");
assert.equal(pendingPair?.after?.location, "Union Station, Toronto", "pending preview shows the final location");
assert.equal(taskPreviewDelta(pendingPair?.before?.tasks, pendingPair?.after?.tasks).added[0]?.text, "Practice problems", "pending preview names the exact added task");
assert.equal((pendingPair?.after as any)?.focusMode, "deep-work", "pending preview carries future planner fields too");
const basePendingPreview = buildEventChangesPreviewChangeSet({
  events: [richBefore],
  changes: parityChanges,
  label: "Calendar update",
  idSeed: "base-parity",
});
assert.ok(basePendingPreview, "base Planner confirmation uses the shared preview engine");
assert.deepEqual(
  eventPreviewPairs(basePendingPreview!)[0]?.after,
  pendingPair?.after,
  "base Planner and conversation Planner show the same final event snapshot",
);

const allDayAction = {
  kind: "create" as const,
  event: {
    title: "Civic holiday",
    category: "life",
    date: "2026-08-03",
    start: "00:00",
    end: "23:59",
    allDay: true,
    reminder: false,
  },
};
const allDayEvent: SchedEvent = {
  id: "all-day-civic-holiday",
  title: "Civic holiday",
  category: "life",
  date: "2026-08-03",
  start: "00:00",
  end: "23:59",
  recurrence: "none",
  allDay: true,
  reminder: false,
};
assert.equal(plannerActionExactEventMatch(allDayAction, allDayEvent), true, "all-day planner actions recognize their own event");
assert.equal(
  plannerActionExactEventMatch(allDayAction, { ...allDayEvent, allDay: false }),
  false,
  "an all-day planner action cannot be mistaken for a timed 24-hour event",
);
assert.equal(
  plannerActionsToEventChanges([allDayAction, allDayAction], []).changes.length,
  1,
  "replaying an all-day create action does not create a duplicate",
);

const reminderAction = {
  kind: "create" as const,
  event: {
    title: "Submit assignment",
    category: "school",
    date: "2026-08-03",
    start: "09:00",
    end: "09:00",
    allDay: false,
    reminder: true,
  },
};
const reminderEvent: SchedEvent = {
  id: "submit-assignment-reminder",
  title: "Submit assignment",
  category: "school",
  date: "2026-08-03",
  start: "09:00",
  end: "09:00",
  recurrence: "none",
  allDay: false,
  reminder: true,
};
assert.equal(plannerActionExactEventMatch(reminderAction, reminderEvent), true, "reminder planner actions recognize their own event");
assert.equal(
  plannerActionsToEventChanges([reminderAction, reminderAction], []).changes.length,
  1,
  "replaying a reminder create action does not create a duplicate",
);
assert.equal(
  buildPlannerPreviewChangeSet({
    events: [reminderEvent],
    actions: [reminderAction],
    label: "Calendar update",
    idSeed: "normal-create",
  }),
  null,
  "normal planner preview suppresses an exact duplicate create",
);
const matchingSenderProposalPreview = buildPlannerProposalCreatePreviewChangeSet({
  events: [reminderEvent],
  action: reminderAction,
  label: "Calendar proposal",
  idSeed: "proposal-create",
});
assert.ok(matchingSenderProposalPreview, "an outgoing proposal remains previewable when the sender already has the event");
const matchingSenderProposalPairs = eventPreviewPairs(matchingSenderProposalPreview!);
assert.equal(matchingSenderProposalPairs.length, 1, "matching sender proposal shows exactly one event intent");
assert.equal(matchingSenderProposalPairs[0].before, undefined, "proposal intent starts before the remote addition");
assert.equal(matchingSenderProposalPairs[0].after?.title, reminderEvent.title, "proposal preview names the exact event");

// App and money confirmations use the same pure apply engine as the real
// mutation, but must not alter state before the user taps Apply.
useStore.getState().applyStoreEntitlement({
  tier: "pro",
  productIdentifier: "fasti_pro_monthly",
  renewsAt: Date.now() + 30 * 86_400_000,
  willRenew: true,
});
const moneyChanges = [{
  domain: "expense" as const,
  op: "add" as const,
  data: {
    title: "Train pass",
    amount: 87.5,
    category: "transport",
    date: "2026-07-15",
    recurring: "monthly",
    flow: "expense",
    essential: true,
    notes: "Zone 1 and 2",
  },
}];
const expensesBeforePreview = useStore.getState().expenses.length;
const pendingMoneyPreview = useStore.getState().previewAppChanges(moneyChanges, "Money update");
assert.ok(pendingMoneyPreview, "money edit produces a non-mutating Before/After preview");
assert.equal(useStore.getState().expenses.length, expensesBeforePreview, "pending money preview cannot mutate the store");
const pendingMoneyPair = appPreviewPairs(pendingMoneyPreview!)[0];
assert.equal(pendingMoneyPair.title, "Train pass", "money preview identifies the exact entry");
const pendingMoneyFields = new Map(pendingMoneyPair.fields.map((field) => [field.label, field.after]));
assert.equal(pendingMoneyFields.get("Amount"), 87.5, "money preview shows the exact amount");
assert.equal(pendingMoneyFields.get("Repeats"), "monthly", "money preview shows recurrence");
assert.equal(pendingMoneyFields.get("Essential"), true, "money preview shows boolean state");
const appliedMoney = useStore.getState().applyAppChanges(moneyChanges, "Money update");
assert.ok(appliedMoney.set, "confirmed money edit creates history");
assert.deepEqual(
  appPreviewPairs(appliedMoney.set!).map((pair) => pair.fields),
  appPreviewPairs(pendingMoneyPreview!).map((pair) => pair.fields),
  "pending and applied money previews expose identical field changes",
);

// Multi-day span preview: creating a trip must show a date RANGE in the "Date"
// field row (not just its start day, which would misrepresent a 5-day trip as a
// single-day event), and extending/shortening an existing span (endDate-only
// change) must surface as that same "Date" row rather than a raw generic field.
{
  const tripCreate: EventChange[] = [{
    type: "add",
    event: {
      title: "Trip to Miami", category: "personal", date: "2026-07-10", start: "00:00", end: "23:59",
      allDay: true, endDate: "2026-07-14",
    } as Omit<SchedEvent, "id">,
  }];
  const createSet = buildEventChangesPreviewChangeSet({ events: [], changes: tripCreate, label: "Add trip", idSeed: "trip-create" });
  assert.ok(createSet, "multi-day create produces a change set");
  const createPair = eventPreviewPairs(createSet!)[0];
  assert.ok(createPair, "multi-day create produces a preview pair");
  assert.equal(createPair.after?.endDate, "2026-07-14", "the created event carries its span's endDate");
  const createDateChange = createPair.changes.find((c) => c.key === "date");
  assert.ok(createDateChange, "a brand-new span still gets a Date row (before is empty, after is the full span)");
  assert.deepEqual(createDateChange!.after, { date: "2026-07-10", endDate: "2026-07-14" }, "the Date row's after-value carries the full span, not just the start day");

  const existingTrip: SchedEvent = {
    id: "trip-1", title: "Trip to Miami", category: "personal", date: "2026-07-10", start: "00:00", end: "23:59",
    allDay: true, endDate: "2026-07-14",
  };
  const extendChange: EventChange[] = [{ type: "edit", id: "trip-1", patch: { endDate: "2026-07-20" } }];
  const extendSet = buildEventChangesPreviewChangeSet({ events: [existingTrip], changes: extendChange, label: "Extend trip", idSeed: "trip-extend" });
  assert.ok(extendSet, "an endDate-only edit produces a change set");
  const extendPair = eventPreviewPairs(extendSet!)[0];
  assert.ok(extendPair, "extending a span produces a preview pair even though only endDate changed");
  const extendDateChange = extendPair.changes.find((c) => c.key === "date");
  assert.ok(extendDateChange, "an endDate-only extension surfaces as a Date row, not a generic/unlabeled field");
  assert.deepEqual(extendDateChange!.before, { date: "2026-07-10", endDate: "2026-07-14" });
  assert.deepEqual(extendDateChange!.after, { date: "2026-07-10", endDate: "2026-07-20" }, "the Date row shows the new, longer span");
  assert.equal(extendPair.changes.some((c) => c.key === "extra:endDate"), false, "endDate never also shows up as a raw generic field once handled explicitly");
}

console.log("planner preview self-test passed");
