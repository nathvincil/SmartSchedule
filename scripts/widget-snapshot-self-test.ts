import assert from "node:assert/strict";
import dayjs from "dayjs";
import { estimateCommuteBetweenPoints, fastestWithin, travelMinutes } from "../src/lib/commute";
import { forgettability } from "../src/lib/reminderScore";
import { currentStreak, streakInfo } from "../src/lib/retention";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";
import { createPomodoroTimer, pause, skip, startSession } from "../src/lib/pomodoro";
import { resolveWidgetFocusAction } from "../src/lib/widgetActions";
import {
  consumeWidgetPomodoroOpenToken,
  isWidgetPomodoroUrl,
  shouldHandleWidgetPomodoroOpen,
} from "../src/lib/widgetNavigation";
import { buildWidgetSnapshot, type WidgetSnapshotState } from "../src/lib/widgetSnapshot";

const now = dayjs("2026-07-31T08:00:00");
const sharedNext: SharedSchedEvent = {
  id: "shared-next",
  title: "Morning seminar",
  category: "school",
  date: "2026-07-31",
  start: "08:30",
  end: "09:00",
  location: "45.5019,-73.5674",
  shareId: "share-1",
  shareOwnerUid: "friend-1",
  shareOwnerName: "Alex",
};
const urgent: SchedEvent = {
  id: "urgent",
  title: "Dentist appointment",
  category: "health",
  date: "2026-07-31",
  start: "12:00",
  end: "13:00",
  priority: "urgent",
  location: "45.5088,-73.5878",
  tasks: [
    { id: "task-1", title: "Bring forms", done: true, trackProgress: true, weight: 2 },
    { id: "task-2", title: "Confirm insurance", done: false, trackProgress: true, progress: 50, weight: 1 },
  ],
};
const state: WidgetSnapshotState = {
  events: [urgent],
  sharedEvents: { "share-1:shared-next": sharedNext },
  shareView: { hiddenShareIds: [], hiddenEventIds: [], hiddenOwnerUids: [], categories: [] },
  goals: { sleepTarget: 8, maxWorkHours: 30, studyTarget: 12, wage: 20, commuteBuffer: 20, commuteMethod: "transit" },
  retention: { completedActionIds: [], dismissedActionIds: [], streakDates: ["2026-07-29", "2026-07-30"] },
  pomodoroSessions: [{ id: "focus-1", completedAt: now.valueOf(), durationMinutes: 25 }],
  pomodoroSettings: { workMinutes: 40, shortBreakMinutes: 5, longBreakMinutes: 15, cyclesBeforeLongBreak: 4 },
  widgetSettings: { theme: "valentines", mode: "dark" },
  appAppearance: { accent: "default", tier: "pro", ownedThemes: [] },
  rotationCycles: [{ id: "cycle", name: "Day A/B", dayLabels: ["Day A", "Day B"], anchorDate: "2026-07-31", skipWeekends: true }],
  breaks: [],
  currentLocation: { lat: 45.4972, lng: -73.5789 },
};

const snapshot = buildWidgetSnapshot(state, now.valueOf());
const roomSnapshot = buildWidgetSnapshot({ ...state, events: [{ ...urgent, room: "H-820" }], todaySourceSelection: ["me"] }, now.valueOf());
assert.equal(roomSnapshot.upNext?.location, `H-820 · ${urgent.location}`, "room appears in native Home/Lock Screen labels without replacing the stored routing address");
assert.equal(roomSnapshot.today.find(e => e.id === urgent.id)?.location, `H-820 · ${urgent.location}`);
assert.equal(roomSnapshot.upNextQueue?.[0].location, `H-820 · ${urgent.location}`);
const roomOnlySnapshot = buildWidgetSnapshot({ ...state, sharedEvents: {}, events: [{ ...urgent, room: "H-820", location: undefined }], todaySourceSelection: ["me"] }, now.valueOf());
assert.equal(roomOnlySnapshot.upNext?.location, "H-820");
assert.equal(roomOnlySnapshot.leaveBy, null, "a room code alone is not a routing destination");
const activeDates = ["2026-07-29", "2026-07-30", "2026-07-31"];
assert.deepEqual(snapshot.streak, { ...streakInfo(activeDates, now), count: 3 });
assert.equal(snapshot.upNext?.id, sharedNext.id, "Up Next includes the visible full-map shared event");
assert.deepEqual(snapshot.lockScreenEventCard, { enabled: true, weekdays: true, weekends: true }, "the event card is available every day by default");
assert.deepEqual(buildWidgetSnapshot({ ...state, eventLiveActivityEnabled: false, eventLiveActivityWeekdaysEnabled: false }, now.valueOf()).lockScreenEventCard,
  { enabled: false, weekdays: false, weekends: true }, "Lock Screen event-card visibility and day choices flow into the native snapshot");
const activeEvent: SchedEvent = { ...urgent, id: "active-event", title: "Class in progress", start: "07:45", end: "09:15" };
const activeSnapshot = buildWidgetSnapshot({ ...state, events: [activeEvent, urgent] }, dayjs("2026-07-31T08:45:00").valueOf());
assert.equal(activeSnapshot.upNext?.id, activeEvent.id, "Up Next keeps the current event at the head until it ends");
assert.deepEqual(activeSnapshot.upNextQueue?.slice(0, 2).map((event) => event.id), [activeEvent.id, sharedNext.id]);
const filteredSnapshot = buildWidgetSnapshot({ ...state, todaySourceSelection: ["me"] }, now.valueOf());
assert.equal(filteredSnapshot.upNext?.id, urgent.id, "Up Next honors the Today source selection");
assert.equal(snapshot.easyToMiss?.id, urgent.id);
assert.equal(snapshot.easyToMiss?.score, forgettability(urgent, [sharedNext, urgent]).score);
assert.deepEqual(snapshot.cycleDay, [{ name: "Day A/B", label: "Day A" }]);
assert.equal(snapshot.appearance.id, "valentines");
assert.equal(snapshot.appearance.mode, "dark");
assert.equal(snapshot.today.length, 2);
// `combineEvents` marks owned sources so automatic fuzzy dedupe cannot undo a
// user's explicit choice after they later separate the pair.
const combinedWidgetState = { ...state, events: [{ ...urgent, combinationSource: true }, { ...urgent, id: "urgent-apple", combinationSource: true }], eventCombinations: [{ id: "widget-group", members: [{ eventId: urgent.id }, { eventId: "urgent-apple" }] }] };
assert.equal(buildWidgetSnapshot(combinedWidgetState, now.valueOf()).today.length, 2, "widget shows one combined appointment plus the shared seminar");
assert.equal(buildWidgetSnapshot({ ...combinedWidgetState, eventCombinations: [] }, now.valueOf()).today.length, 3, "separation restores both originals to the widget");
const mixedCombination = buildWidgetSnapshot({ ...state,
  sharedEvents: { shared: { ...sharedNext, start: "11:30", end: "12:30" } },
  eventCombinations: [{ id: "mixed", members: [{ eventId: urgent.id }, { eventId: sharedNext.id, shareId: sharedNext.shareId }] }],
  todaySourceSelection: ["me"],
}, now.valueOf());
assert.equal(mixedCombination.upNext?.id, urgent.id, "Me filter retains the owned original within a mixed-source combination");
assert.equal(mixedCombination.upNext?.start, "12:00", "filtered-out source times cannot leak into Up Next");
assert.equal(snapshot.today.find((event) => event.id === urgent.id)?.taskProgress, 83);
assert.deepEqual(snapshot.focus, {
  status: "idle",
  phase: "work",
  durationMs: 2_400_000,
  remainingMs: 2_400_000,
  workMinutes: 40,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  workSeconds: 2400,
  shortBreakSeconds: 300,
  longBreakSeconds: 900,
  cyclesBeforeLongBreak: 4,
  completedWorkCycles: 0,
  updatedAt: 0,
});
assert.deepEqual(snapshot.progress, { completedTasks: 1, totalTasks: 2, percent: 83, focusMinutes: 25 });

const commute = estimateCommuteBetweenPoints(
  { lat: state.currentLocation!.lat, lon: state.currentLocation!.lng },
  { lat: 45.5019, lon: -73.5674 },
);
assert.equal(snapshot.leaveBy?.distanceKm, commute.km);
assert.equal(snapshot.leaveBy?.travelMinutes, commute.byMethod.transit);
assert.equal(snapshot.leaveBy?.fastestMethod, fastestWithin(commute, 30));
assert.ok(travelMinutes(commute.km, "transit") > 0, "real commute duration helper remains the source of method math");
assert.ok(JSON.stringify(snapshot).length < 2_500, "widget payload remains small");

const today = dayjs();
assert.equal(currentStreak([today.subtract(1, "day").format("YYYY-MM-DD"), today.format("YYYY-MM-DD")]), 2);

const empty = buildWidgetSnapshot({
  events: [],
  sharedEvents: {},
  shareView: { hiddenShareIds: [], hiddenEventIds: [], hiddenOwnerUids: [], categories: [] },
  goals: { sleepTarget: 8, maxWorkHours: 30, studyTarget: 12, wage: 20, commuteBuffer: 20 },
  retention: { completedActionIds: [], dismissedActionIds: [], streakDates: [] },
  pomodoroSessions: [],
  rotationCycles: [],
  breaks: [],
}, now.valueOf());
assert.deepEqual(empty.streak, { count: 0, alive: false, includesToday: false });
assert.equal(empty.upNext, null);
assert.equal(empty.easyToMiss, null);
assert.equal(empty.leaveBy, null);
assert.deepEqual(empty.cycleDay, []);
assert.equal(empty.appearance.id, "default");
assert.deepEqual(empty.today, []);
assert.equal(empty.focus.status, "idle");
assert.deepEqual(empty.progress, { completedTasks: 0, totalTasks: 0, percent: 0, focusMinutes: 0 });
assert.ok(Number.isFinite(Date.parse(empty.generatedAt)));

const focusSettings = { workMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, cyclesBeforeLongBreak: 4 };
const idleTimer = createPomodoroTimer(focusSettings);
const actionAt = now.valueOf();
const startedFromWidget = resolveWidgetFocusAction({
  actions: [{ type: "startFocus", at: actionAt }],
  currentTimer: idleTimer,
  settings: focusSettings,
  now: actionAt + 1_000,
});
assert.equal(startedFromWidget.status, "started", "a fresh native widget tap starts the real timer");
if (startedFromWidget.status === "started") assert.equal(startedFromWidget.timer.startedAt, actionAt);
if (startedFromWidget.status === "started") {
  assert.equal(startedFromWidget.timer.updatedAt, actionAt, "a widget start carries a native freshness marker");
}

const existingTimer = startSession(focusSettings, actionAt - 60_000);
assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "startFocus", at: actionAt }],
  currentTimer: existingTimer,
  settings: focusSettings,
  now: actionAt,
}).status, "already-running", "a repeated tap never restarts a live session");

assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "startFocus", at: actionAt - 31 * 60_000 }],
  currentTimer: idleTimer,
  settings: focusSettings,
  now: actionAt,
}).status, "stale", "an abandoned widget action cannot create a ghost session later");

const futureTap = resolveWidgetFocusAction({
  actions: [{ type: "startFocus", at: actionAt + 60_000 }],
  currentTimer: idleTimer,
  settings: focusSettings,
  now: actionAt,
});
assert.equal(futureTap.status, "started");
if (futureTap.status === "started") assert.equal(futureTap.timer.startedAt, actionAt, "future clock skew is clamped");

const pausedFromWidget = resolveWidgetFocusAction({
  actions: [{ type: "toggleFocusPause", at: actionAt }],
  currentTimer: startSession(focusSettings, actionAt - 60_000),
  settings: focusSettings,
  now: actionAt,
});
assert.equal(pausedFromWidget.status, "paused", "the widget pauses the canonical timer");
if (pausedFromWidget.status === "paused") {
  assert.equal(pausedFromWidget.timer.pausedRemainingMs, 24 * 60_000);
  const resumedFromWidget = resolveWidgetFocusAction({
    actions: [{ type: "toggleFocusPause", at: actionAt + 5_000 }],
    currentTimer: pausedFromWidget.timer,
    settings: focusSettings,
    now: actionAt + 5_000,
  });
  assert.equal(resumedFromWidget.status, "resumed", "the same widget control resumes a paused timer");
  if (resumedFromWidget.status === "resumed") assert.equal(resumedFromWidget.timer.durationMs, 24 * 60_000);
}

const skippedFromWidget = resolveWidgetFocusAction({
  actions: [{ type: "skipFocus", at: actionAt }],
  currentTimer: startSession(focusSettings, actionAt - 60_000),
  settings: focusSettings,
  now: actionAt,
});
assert.equal(skippedFromWidget.status, "skipped", "the widget advances to the next phase");
if (skippedFromWidget.status === "skipped") {
  assert.equal(skippedFromWidget.timer.phase, "shortBreak");
  assert.equal(skippedFromWidget.timer.completedWorkCycles, 0, "skipping does not claim a completed focus cycle");
}

const completedFromWidget = resolveWidgetFocusAction({
  actions: [{ type: "completeFocus", at: actionAt }],
  currentTimer: startSession(focusSettings, actionAt - 25 * 60_000),
  settings: focusSettings,
  now: actionAt + 1_000,
});
assert.equal(completedFromWidget.status, "completed", "an expired native session advances through the canonical timer state machine");
if (completedFromWidget.status === "completed") {
  assert.equal(completedFromWidget.timer.phase, "shortBreak");
  assert.equal(completedFromWidget.timer.completedWorkCycles, 1, "a completed work session advances the cycle exactly once");
  assert.equal(completedFromWidget.timer.durationMs, 5 * 60_000);
}

const resetFromWidget = resolveWidgetFocusAction({
  actions: [{ type: "resetFocus", at: actionAt }],
  currentTimer: startSession(focusSettings, actionAt - 60_000, { linkedEventId: "event-1" }),
  settings: focusSettings,
  now: actionAt,
});
assert.equal(resetFromWidget.status, "reset", "the widget restores a clean idle timer");
if (resetFromWidget.status === "reset") {
  assert.equal(resetFromWidget.timer.status, "idle");
  assert.equal(resetFromWidget.timer.linkedEventId, undefined);
}

const replayedWidgetActions = resolveWidgetFocusAction({
  actions: [
    { type: "toggleFocusPause", at: actionAt + 1_000 },
    { type: "startFocus", at: actionAt },
  ],
  currentTimer: idleTimer,
  settings: focusSettings,
  now: actionAt + 2_000,
});
assert.equal(replayedWidgetActions.status, "paused", "queued controls replay chronologically even if native returns them out of order");
if (replayedWidgetActions.status === "paused") assert.equal(replayedWidgetActions.timer.pausedRemainingMs, 24 * 60_000 + 59_000);

const nativePauseAt = actionAt + 10_000;
const alreadyPausedNatively = pause(startSession(focusSettings, actionAt - 60_000), nativePauseAt);
assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "toggleFocusPause", at: nativePauseAt }],
  currentTimer: alreadyPausedNatively,
  settings: focusSettings,
  now: nativePauseAt + 500,
}).status, "none", "an optimistically imported native pause is not toggled back to running");

const nativeSkipAt = actionAt + 20_000;
const alreadySkippedNatively = skip(startSession(focusSettings, actionAt - 60_000), focusSettings, nativeSkipAt);
assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "skipFocus", at: nativeSkipAt }],
  currentTimer: alreadySkippedNatively,
  settings: focusSettings,
  now: nativeSkipAt + 500,
}).status, "none", "an optimistically imported native skip cannot advance two phases");

const nativeResetAt = actionAt + 30_000;
assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "resetFocus", at: nativeResetAt }],
  currentTimer: createPomodoroTimer(focusSettings, nativeResetAt),
  settings: focusSettings,
  now: nativeResetAt + 500,
}).status, "none", "an optimistically imported native reset is acknowledged once");

const nativeStartAt = actionAt + 40_000;
const laterPauseAt = nativeStartAt + 5_000;
const replayAfterImportedStart = resolveWidgetFocusAction({
  actions: [
    { type: "startFocus", at: nativeStartAt },
    { type: "toggleFocusPause", at: laterPauseAt },
  ],
  currentTimer: startSession(focusSettings, nativeStartAt),
  settings: focusSettings,
  now: laterPauseAt,
});
assert.equal(replayAfterImportedStart.status, "paused", "commands after an imported native revision still reconcile");

assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "toggleFocusPause", at: actionAt }],
  currentTimer: startSession(focusSettings, actionAt - 25 * 60_000),
  settings: focusSettings,
  now: actionAt,
}).status, "none", "pausing an elapsed timer cannot create a paused 0:00 session");

assert.equal(resolveWidgetFocusAction({
  actions: [{ type: "startFocus", at: Number.NaN }, { type: "unknown", at: actionAt }],
  currentTimer: idleTimer,
  settings: focusSettings,
  now: actionAt,
}).status, "none", "malformed and unknown widget actions are ignored");

assert.equal(isWidgetPomodoroUrl("fasti://widget/pomodoro"), true, "the Pomodoro widget body opens its in-app context");
assert.equal(isWidgetPomodoroUrl("fasti://widget/pomodoro/start"), true, "the current start action routes to Pomodoro");
assert.equal(isWidgetPomodoroUrl("fasti://widget/focus/start"), true, "installed legacy focus widgets remain compatible");
assert.equal(isWidgetPomodoroUrl("fasti://widget"), false, "generic widgets do not open Pomodoro");
assert.equal(isWidgetPomodoroUrl("https://getfasti.com/pomodoro"), false, "untrusted lookalike URLs are not treated as widget actions");
assert.equal(consumeWidgetPomodoroOpenToken(4, 4), 0, "Home consumes the widget request it handled");
assert.equal(consumeWidgetPomodoroOpenToken(5, 4), 5, "a newer widget request survives an older Home render");
assert.equal(shouldHandleWidgetPomodoroOpen(0, actionAt), true, "the first widget navigation is accepted");
assert.equal(shouldHandleWidgetPomodoroOpen(actionAt, actionAt + 500), false, "the URL and native bridge cannot open Pomodoro twice");
assert.equal(shouldHandleWidgetPomodoroOpen(actionAt, actionAt + 3_000), true, "a later deliberate widget tap is accepted");
assert.equal(shouldHandleWidgetPomodoroOpen(actionAt, actionAt - 1), true, "clock rollback cannot permanently suppress widget navigation");

console.log("widget snapshot self-test passed");
