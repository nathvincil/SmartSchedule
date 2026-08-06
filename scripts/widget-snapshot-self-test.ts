import assert from "node:assert/strict";
import dayjs from "dayjs";
import { estimateCommuteBetweenPoints, fastestWithin, travelMinutes } from "../src/lib/commute";
import { forgettability } from "../src/lib/reminderScore";
import { currentStreak, streakInfo } from "../src/lib/retention";
import type { SchedEvent, SharedSchedEvent } from "../src/lib/types";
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
};
const state: WidgetSnapshotState = {
  events: [urgent],
  sharedEvents: { "share-1:shared-next": sharedNext },
  shareView: { hiddenShareIds: [], hiddenEventIds: [], hiddenOwnerUids: [], categories: [] },
  goals: { sleepTarget: 8, maxWorkHours: 30, studyTarget: 12, wage: 20, commuteBuffer: 20, commuteMethod: "transit" },
  retention: { completedActionIds: [], dismissedActionIds: [], streakDates: ["2026-07-29", "2026-07-30"] },
  pomodoroSessions: [{ id: "focus-1", completedAt: now.valueOf(), durationMinutes: 25 }],
  rotationCycles: [{ id: "cycle", name: "Day A/B", dayLabels: ["Day A", "Day B"], anchorDate: "2026-07-31", skipWeekends: true }],
  breaks: [],
  currentLocation: { lat: 45.4972, lng: -73.5789 },
};

const snapshot = buildWidgetSnapshot(state, now.valueOf());
const activeDates = ["2026-07-29", "2026-07-30", "2026-07-31"];
assert.deepEqual(snapshot.streak, { ...streakInfo(activeDates, now), count: 3 });
assert.equal(snapshot.upNext?.id, sharedNext.id, "Up Next includes the visible full-map shared event");
assert.equal(snapshot.easyToMiss?.id, urgent.id);
assert.equal(snapshot.easyToMiss?.score, forgettability(urgent, [sharedNext, urgent]).score);
assert.deepEqual(snapshot.cycleDay, [{ name: "Day A/B", label: "Day A" }]);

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
assert.ok(Number.isFinite(Date.parse(empty.generatedAt)));

console.log("widget snapshot self-test passed");
