import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { deterministicCalendarChangesFromText, deterministicCalendarFollowupEdit, normalizePlannerCalendarChanges, repairCalendarChangesFromMessage, resolvePlannerDateIntent, weekdayForIso } from "../src/lib/plannerDateGuard";

const TODAY = "2026-07-02"; // Thursday

function expectDate(message: string, expected: string, today = TODAY) {
  const intent = resolvePlannerDateIntent(message, today);
  assert.equal(intent?.date, expected, message);
  const weekday = weekdayForIso(expected);
  if (intent?.weekday != null) assert.equal(weekday, intent.weekday, `${message} resolved to the wrong weekday`);
}

function expectNoIntent(message: string, today = TODAY) {
  assert.equal(resolvePlannerDateIntent(message, today), null, message);
}

expectDate("add yoga today at 8", "2026-07-02");
expectDate("add yoga tomorrow at 8", "2026-07-03");
expectDate("add yoga day after tomorrow at 8", "2026-07-04");
expectDate("add yoga on Thursday at 8", "2026-07-02");
expectDate("add yoga next Thursday at 8", "2026-07-09");
expectDate("add yoga on Friday at 8", "2026-07-03");
expectDate("add yoga on Saturday at 8", "2026-07-04");
expectDate("add yoga on Monday at 8", "2026-07-06");

expectDate("add yoga July 4th at 8", "2026-07-04");
expectDate("add yoga July the 4th at 8", "2026-07-04");
expectDate("add yoga 2026-07-04 at 8", "2026-07-04");
expectDate("add yoga 7/4 at 8", "2026-07-04");
expectDate("add yoga January 3", "2027-01-03", "2026-12-20");

expectDate("ajoute yoga samedi a 8h", "2026-07-04");
expectDate("ajoute yoga demain a 8h", "2026-07-03");
expectDate("ajoute yoga apres-demain a 8h", "2026-07-04");
expectDate("ajoute yoga le 4 juillet a 8h", "2026-07-04");

expectDate("agrega yoga el sabado a las 8", "2026-07-04");
expectDate("agrega yoga manana a las 8", "2026-07-03");
expectDate("agrega yoga pasado manana a las 8", "2026-07-04");
expectDate("agrega yoga el 4 de julio a las 8", "2026-07-04");

expectDate("adiciona yoga sabado as 8", "2026-07-04");
expectDate("adiciona yoga amanha as 8", "2026-07-03");
expectDate("adiciona yoga depois de amanha as 8", "2026-07-04");
expectDate("adiciona yoga 4 de julho as 8", "2026-07-04");

expectDate("yoga am samstag um 8", "2026-07-04");
expectDate("yoga morgen um 8", "2026-07-03");
expectDate("yoga ubermorgen um 8", "2026-07-04");
expectDate("yoga am 4. Juli um 8", "2026-07-04");

expectNoIntent("add yoga on monday wednesday and friday at 8");
expectNoIntent("add yoga on Saturday July 5 at 8");
expectNoIntent("add yoga on February 30 at 8");

const repairedAdd = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: {
      title: "yoga",
      category: "fitness",
      date: "2026-07-05",
      start: "08:00",
      end: "09:00",
      recurrence: "none",
    },
  },
], "add yoga on Saturday at 8", TODAY);
assert.equal(repairedAdd.repaired, true);
assert.equal(repairedAdd.changes[0].event.date, "2026-07-04");

const modelStyleAdd = normalizePlannerCalendarChanges([
  {
    op: "add" as const,
    event: {
      subject: "Yoga session",
      start: "2026-07-04T08:00:00",
      end: "2026-07-04T09:00:00",
      category: "Fitness",
      recurrence: "None",
    },
  },
]);
assert.equal(modelStyleAdd[0].event.title, "Yoga session");
assert.equal(modelStyleAdd[0].event.date, "2026-07-04");
assert.equal(modelStyleAdd[0].event.start, "08:00");
assert.equal(modelStyleAdd[0].event.end, "09:00");
assert.equal(modelStyleAdd[0].event.category, "fitness");
assert.equal(modelStyleAdd[0].event.recurrence, "none");

const workdayRepair = repairCalendarChangesFromMessage([
  {
    op: "add" as const,
    event: {
      title: "Work",
      category: "work",
      date: "2026-07-06",
      start: "08:30",
      end: "16:30",
      recurrence: "weekly",
    },
  },
], "addwork every workday from 8:30 to 4:30 pm", "2026-07-05");
assert.equal(workdayRepair.workdayExpanded, true, "workday requests should be deterministically expanded");
assert.deepEqual(
  workdayRepair.changes.map((change: any) => change.event.date),
  ["2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10"],
  "every workday should create Mon-Fri anchors, not one Monday series",
);
assert.deepEqual(
  workdayRepair.changes.map((change: any) => change.event.recurrence),
  ["weekly", "weekly", "weekly", "weekly", "weekly"],
  "each workday anchor should repeat weekly",
);

const partialWeekdayRepair = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: { title: "Study", category: "school", date: "2026-07-08", start: "18:00", end: "19:00", recurrence: "daily" },
  },
  {
    type: "add" as const,
    event: { title: "Study", category: "school", date: "2026-07-10", start: "18:00", end: "19:00", recurrence: "daily" },
  },
], "schedule study every weekday at 6pm", "2026-07-07");
assert.deepEqual(
  partialWeekdayRepair.changes.map((change: any) => change.event.date),
  ["2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10", "2026-07-13"],
  "partial weekday outputs should be repaired to the next occurrence of each weekday",
);

const unsafeDeleteOnly = repairCalendarChangesFromMessage([
  { op: "delete" as const, id: "work-series" },
], "make work every workday instead", "2026-07-05");
assert.equal(unsafeDeleteOnly.blockedUnsafeDelete, true, "correction-style weekday requests must not silently delete a series");
assert.deepEqual(unsafeDeleteOnly.changes, [], "unsafe delete-only repair should drop the destructive change");

const explicitDelete = repairCalendarChangesFromMessage([
  { op: "delete" as const, id: "work-series" },
], "delete work every workday", "2026-07-05");
assert.equal(explicitDelete.blockedUnsafeDelete, false, "explicit delete requests should remain possible");
assert.deepEqual(explicitDelete.changes, [{ op: "delete", id: "work-series" }]);

const deterministicWorkday = deterministicCalendarChangesFromText("addwork every workday from 8:30 to 4:30 pm", "2026-07-05");
assert.ok(deterministicWorkday, "simple workday schedule requests should bypass model improvisation");
assert.equal(deterministicWorkday.reply, "I've added Work every weekday from 8:30 AM to 4:30 PM.");
assert.deepEqual(
  deterministicWorkday.changes.map((change: any) => change.event.date),
  ["2026-07-06", "2026-07-07", "2026-07-08", "2026-07-09", "2026-07-10"],
  "deterministic workday requests should anchor one weekly event to each weekday",
);
assert.deepEqual(
  deterministicWorkday.changes.map((change: any) => ({
    title: change.event.title,
    category: change.event.category,
    start: change.event.start,
    end: change.event.end,
    recurrence: change.event.recurrence,
  })),
  [
    { title: "Work", category: "work", start: "08:30", end: "16:30", recurrence: "weekly" },
    { title: "Work", category: "work", start: "08:30", end: "16:30", recurrence: "weekly" },
    { title: "Work", category: "work", start: "08:30", end: "16:30", recurrence: "weekly" },
    { title: "Work", category: "work", start: "08:30", end: "16:30", recurrence: "weekly" },
    { title: "Work", category: "work", start: "08:30", end: "16:30", recurrence: "weekly" },
  ],
);

const deterministicCustomWeekdays = deterministicCalendarChangesFromText("schedule study every Monday Wednesday Friday from 6 to 8 pm", "2026-07-05");
assert.ok(deterministicCustomWeekdays);
assert.equal(deterministicCustomWeekdays.reply, "I've added Study every Monday, Wednesday, Friday from 6:00 PM to 8:00 PM.");
assert.deepEqual(
  deterministicCustomWeekdays.changes.map((change: any) => [change.event.title, change.event.date, change.event.start, change.event.end, change.event.recurrence]),
  [
    ["Study", "2026-07-06", "18:00", "20:00", "weekly"],
    ["Study", "2026-07-08", "18:00", "20:00", "weekly"],
    ["Study", "2026-07-10", "18:00", "20:00", "weekly"],
  ],
);

const deterministicDaily = deterministicCalendarChangesFromText("schedule gym every day from 7 to 8 am", "2026-07-05");
assert.ok(deterministicDaily);
assert.deepEqual(deterministicDaily.changes, [{
  op: "add",
  event: { title: "Gym", category: "fitness", date: "2026-07-05", start: "07:00", end: "08:00", recurrence: "daily" },
}]);

const deterministicWithTasks = deterministicCalendarChangesFromText("schedule study every Monday from 6 to 8 pm with tasks read chapter 4, practice quiz", "2026-07-05");
assert.ok(deterministicWithTasks);
assert.equal(deterministicWithTasks.changes[0].event.title, "Study");
assert.deepEqual(deterministicWithTasks.changes[0].event.tasks, [
  { id: "planner-task-0-read-chapter-4", text: "read chapter 4", done: false },
  { id: "planner-task-1-practice-quiz", text: "practice quiz", done: false },
]);

const deterministicFinite = deterministicCalendarChangesFromText("add work every weekday from 8 to 4 pm for 4 weeks", "2026-07-05");
assert.ok(deterministicFinite);
assert.equal(deterministicFinite.changes[0].event.title, "Work");
assert.equal(deterministicFinite.changes[0].event.recurrenceEnd, "2026-08-02");
assert.ok(deterministicFinite.changes.every((change: any) => change.event.recurrenceEnd === "2026-08-02"));

const deterministicUntil = deterministicCalendarChangesFromText("schedule lab every Tuesday from 2 to 4 pm until Aug 31", "2026-07-05");
assert.ok(deterministicUntil);
assert.equal(deterministicUntil.changes[0].event.title, "Lab");
assert.equal(deterministicUntil.changes[0].event.date, "2026-07-07");
assert.equal(deterministicUntil.changes[0].event.recurrenceEnd, "2026-08-31");

assert.equal(
  deterministicCalendarChangesFromText("delete work every workday from 8 to 4 pm", "2026-07-05"),
  null,
  "deterministic calendar creation must not handle destructive recurring delete requests",
);

const repairedEdit = repairCalendarChangesFromMessage([
  { op: "edit" as const, id: "event-1", patch: { date: "2026-07-05", start: "08:00" } },
], "move it to Saturday at 8", TODAY);
assert.equal(repairedEdit.repaired, true);
assert.equal(repairedEdit.changes[0].patch.date, "2026-07-04");

const alreadyCorrect = repairCalendarChangesFromMessage([
  { type: "add" as const, event: { title: "yoga", date: "2026-07-04", start: "08:00", end: "09:00" } },
], "add yoga Saturday at 8", TODAY);
assert.equal(alreadyCorrect.repaired, false);

const conflict = repairCalendarChangesFromMessage([
  { type: "add" as const, event: { title: "yoga", date: "2026-07-05", start: "08:00", end: "09:00" } },
], "add yoga Saturday July 5 at 8", TODAY);
assert.equal(conflict.repaired, false);

const notificationLeadMustNotCollapseTimedEdit = repairCalendarChangesFromMessage([
  {
    type: "edit" as const,
    id: "event-1",
    patch: {
      start: "13:15",
      end: "13:15",
      allDay: false,
      reminder: true,
      reminderLeadMinutes: 30,
    },
  },
], "move it from 1:15 PM to 2:45 PM and set its reminder to 30 minutes", TODAY);
assert.equal(notificationLeadMustNotCollapseTimedEdit.repaired, true);
assert.deepEqual(notificationLeadMustNotCollapseTimedEdit.changes[0].patch, {
  start: "13:15",
  end: "14:45",
  allDay: false,
  reminder: false,
  reminderLeadMinutes: 30,
});

const explicitReminderItem = repairCalendarChangesFromMessage([
  {
    type: "add" as const,
    event: { title: "Call mom", date: "2026-07-04", start: "13:00", end: "13:00", allDay: false, reminder: true },
  },
], "add a reminder to call mom from 1 PM to 2 PM", TODAY);
assert.equal(explicitReminderItem.repaired, false, "an explicit reminder-item request keeps reminder semantics");
assert.equal(explicitReminderItem.changes[0].event.reminder, true);

const followupContext = {
  events: [{
    id: "event-interview",
    title: "Interview with Associate Dean",
    date: "2026-07-28",
    start: "10:00",
    end: "11:00",
    location: "",
    notes: "Bring portfolio",
  }],
  plannerState: {
    lastApplyResult: {
      calendar: { appliedIds: ["event-interview"], editedIds: [] },
    },
    recentPlannerActions: [],
  },
};
const deterministicFollowup = deterministicCalendarFollowupEdit(
  "Modify the address for guy Concordia station and add EV 2.301 in notes",
  followupContext,
);
assert.ok(deterministicFollowup, "location and notes follow-up should work without the model");
assert.deepEqual(deterministicFollowup.changes, [{
  op: "edit",
  id: "event-interview",
  patch: {
    location: "Guy-Concordia station",
    notes: "Bring portfolio\nEV 2.301",
  },
}]);
assert.match(deterministicFollowup.reply, /Interview with Associate Dean/);

const explicitFollowup = deterministicCalendarFollowupEdit(
  "Change Interview with Associate Dean location to Hall Building",
  {
    ...followupContext,
    events: [
      ...followupContext.events,
      { id: "event-other", title: "Doctor appointment", location: "", notes: "" },
    ],
    plannerState: {
      ...followupContext.plannerState,
      lastApplyResult: { calendar: { appliedIds: ["event-other"], editedIds: [] } },
    },
  },
);
assert.deepEqual(explicitFollowup?.changes, [{
  op: "edit",
  id: "event-interview",
  patch: { location: "Hall Building" },
}]);

assert.equal(
  deterministicCalendarFollowupEdit(
    "Add EV 2.301 in notes",
    {
      events: [
        followupContext.events[0],
        { id: "event-other", title: "Doctor appointment", location: "", notes: "" },
      ],
      plannerState: {
        lastApplyResult: {
          calendar: { appliedIds: ["event-interview", "event-other"], editedIds: [] },
        },
      },
    },
  ),
  null,
  "ambiguous multi-event follow-ups must not guess",
);
assert.equal(
  deterministicCalendarFollowupEdit("What is the location?", followupContext),
  null,
  "read-only questions must not become edits",
);
assert.equal(
  deterministicCalendarFollowupEdit("Change the location using that screenshot", followupContext),
  null,
  "visual-reference edits must stay on the multimodal path",
);

const start = performance.now();
for (let i = 0; i < 1000; i++) {
  resolvePlannerDateIntent("add yoga Saturday at 8am until 9am", TODAY);
  resolvePlannerDateIntent("ajoute yoga le 4 juillet a 8h", TODAY);
  resolvePlannerDateIntent("agrega yoga pasado manana a las 8", TODAY);
}
const elapsedMs = performance.now() - start;
assert.ok(elapsedMs < 250, `date guard should stay cheap; took ${elapsedMs.toFixed(1)}ms`);

console.log("planner date-guard self-test passed");
