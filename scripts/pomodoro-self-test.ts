import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { durationForPhase, formatPomodoroDurationInput, normalizePomodoroSettings, parsePomodoroDuration, pause, remainingTime, resume, startSession, tick } from "../src/lib/pomodoro";
import type { PomodoroSettings, PomodoroTimerState } from "../src/lib/types";

const settings: PomodoroSettings = { workMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, cyclesBeforeLongBreak: 4 };
const MINUTE = 60_000;
const start = 1_800_000_000_000;

const preciseSettings = normalizePomodoroSettings({
  workMinutes: 25,
  shortBreakMinutes: 5,
  shortBreakSeconds: 150,
  longBreakMinutes: 15,
  cyclesBeforeLongBreak: 4,
});
assert.equal(parsePomodoroDuration("2.5", 180), 150, "decimal minutes should normalize to exact seconds");
assert.equal(parsePomodoroDuration("2:30", 180), 150, "clock-style input should normalize to seconds");
assert.equal(parsePomodoroDuration("150s", 180), 150, "explicit seconds should be supported");
assert.equal(formatPomodoroDurationInput(150), "2.5", "exact half-minute values should stay friendly to edit");
assert.equal(preciseSettings.shortBreakSeconds, 150, "a short break keeps its exact seconds");
assert.equal(durationForPhase(preciseSettings, "shortBreak"), 150_000, "2 min 30 sec becomes a 150-second phase");

const disabledSettings: PomodoroSettings = { workMinutes: 0, shortBreakMinutes: 0, longBreakMinutes: 0, cyclesBeforeLongBreak: 0 };
const disabledTick = tick(startSession(disabledSettings, start), disabledSettings, start);
assert.equal(disabledTick.state.status, "idle", "a fully disabled Pomodoro stays idle instead of spinning through zero phases");
assert.equal(disabledTick.completed.length, 0, "a fully disabled Pomodoro does not manufacture completed sessions");

let state: PomodoroTimerState = startSession(settings, start);
for (let cycle = 1; cycle <= 4; cycle++) {
  const workEnd = (state.startedAt || 0) + state.durationMs;
  const workResult = tick(state, settings, workEnd);
  assert.equal(workResult.completed.length, 1, `work cycle ${cycle} is logged exactly once`);
  assert.equal(workResult.completed[0].durationMinutes, 25);
  assert.equal(workResult.state.phase, cycle === 4 ? "longBreak" : "shortBreak", `cycle ${cycle} chooses the correct break`);
  assert.equal(workResult.state.completedWorkCycles, cycle);
  state = workResult.state;
  if (cycle < 4) {
    const breakEnd = (state.startedAt || 0) + state.durationMs;
    const breakResult = tick(state, settings, breakEnd);
    assert.equal(breakResult.completed.length, 0, "breaks are not added to the completed focus log");
    assert.equal(breakResult.state.phase, "work");
    state = breakResult.state;
  }
}

const backgrounded = startSession(settings, start);
const afterGap = tick(backgrounded, settings, start + 30 * MINUTE);
assert.equal(afterGap.completed.length, 1, "a stored timestamp crosses the work phase during a background gap");
assert.equal(afterGap.state.phase, "work", "the elapsed short break also advances to the next work phase");
assert.equal(afterGap.remainingMs, 25 * MINUTE, "the next phase derives its full remaining time from timestamps");

const running = startSession(settings, start);
const paused = pause(running, start + 10 * MINUTE);
assert.equal(paused.status, "paused");
assert.equal(remainingTime(paused, start + 90 * MINUTE), 15 * MINUTE, "paused time does not keep counting down");
const resumed = resume(paused, start + 90 * MINUTE);
assert.equal(remainingTime(resumed, start + 95 * MINUTE), 10 * MINUTE, "resume counts only post-resume elapsed time");
assert.equal(tick(resumed, settings, start + 105 * MINUTE).state.phase, "shortBreak", "resumed work completes at the preserved deadline");

const iosIntents = readFileSync("ios/App/Shared/PomodoroWidgetIntents.swift", "utf8");
const iosMutate = iosIntents.slice(
  iosIntents.indexOf("private static func mutate"),
  iosIntents.indexOf("private static func rootSnapshot"),
);
assert.ok(
  iosMutate.indexOf("WidgetCenter.shared.reloadTimelines") < iosMutate.indexOf("queue(action:"),
  "iOS refreshes the optimistic widget snapshot before app and Live Activity reconciliation",
);

const androidProvider = readFileSync(
  "android/app/src/main/java/com/getfasti/app/FastiWidgetProvider.java",
  "utf8",
);
for (const [name, startMarker, endMarker] of [
  ["start", "static void startFocus", "/**\n     * The foreground service owns"],
  ["pause, resume, skip, and reset", "private static void applyFocusAction", "private static long focusDuration"],
] as const) {
  const block = androidProvider.slice(androidProvider.indexOf(startMarker), androidProvider.indexOf(endMarker));
  assert.ok(
    block.indexOf("updateFocusNow(context)") < block.indexOf("WidgetBridgePlugin.queueAction"),
    `Android redraws ${name} optimistically before queuing app reconciliation`,
  );
  assert.ok(
    block.indexOf("updateFocusNow(context)") < block.indexOf("PomodoroForegroundService.sync"),
    `Android redraws ${name} optimistically before foreground-service reconciliation`,
  );
}

console.log("pomodoro self-test passed");
