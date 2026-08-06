import assert from "node:assert/strict";
import { pause, remainingTime, resume, startSession, tick } from "../src/lib/pomodoro";
import type { PomodoroSettings, PomodoroTimerState } from "../src/lib/types";

const settings: PomodoroSettings = { workMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, cyclesBeforeLongBreak: 4 };
const MINUTE = 60_000;
const start = 1_800_000_000_000;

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

console.log("pomodoro self-test passed");
