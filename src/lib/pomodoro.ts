import type { PomodoroPhase, PomodoroSettings, PomodoroTimerState } from "./types";

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  workSeconds: 25 * 60,
  shortBreakSeconds: 5 * 60,
  longBreakSeconds: 15 * 60,
  cyclesBeforeLongBreak: 4,
};

export interface CompletedPomodoroPhase {
  completedAt: number;
  durationMinutes: number;
  linkedEventId?: string;
  courseId?: string;
}

export interface PomodoroTickResult {
  state: PomodoroTimerState;
  remainingMs: number;
  completed: CompletedPomodoroPhase[];
}

/** Parse a typed duration. Bare values are minutes, so `2.5` becomes 2m 30s.
 * Clock-style (`2:30`) and explicit-second (`150s`) values are accepted too. */
export function parsePomodoroDuration(raw: unknown, maxMinutes: number): number | null {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text) return null;
  let seconds: number;
  const clock = text.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (clock) {
    seconds = Number(clock[1]) * 60 + Number(clock[2]);
  } else {
    const value = text.match(/^(\d+(?:\.\d+)?)\s*(h|hours?|m|mins?|minutes?|s|secs?|seconds?)?$/);
    if (!value) return null;
    const amount = Number(value[1]);
    const unit = value[2] || "m";
    seconds = unit.startsWith("h") ? amount * 3600 : unit.startsWith("s") ? amount : amount * 60;
  }
  if (!Number.isFinite(seconds)) return null;
  return Math.max(0, Math.min(maxMinutes * 60, Math.round(seconds)));
}

/** Keep exact half-minute values easy to edit; use m:ss for other second values. */
export function formatPomodoroDurationInput(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (remainder === 0) return String(minutes);
  if (remainder % 15 === 0) return String(Number((seconds / 60).toFixed(2)));
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function normalizePomodoroSettings(value?: Partial<PomodoroSettings> | null): PomodoroSettings {
  const number = (raw: unknown, fallback: number, min: number, max: number) => {
    const parsed = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : fallback;
  };
  const durationSeconds = (seconds: unknown, minutes: unknown, fallbackMinutes: number, maxMinutes: number) => {
    const legacySeconds = typeof minutes === "number" || typeof minutes === "string" ? Number(minutes) * 60 : NaN;
    return number(seconds, Number.isFinite(legacySeconds) ? legacySeconds : fallbackMinutes * 60, 0, maxMinutes * 60);
  };
  const workSeconds = durationSeconds(value?.workSeconds, value?.workMinutes, DEFAULT_POMODORO_SETTINGS.workMinutes, 180);
  const shortBreakSeconds = durationSeconds(value?.shortBreakSeconds, value?.shortBreakMinutes, DEFAULT_POMODORO_SETTINGS.shortBreakMinutes, 60);
  const longBreakSeconds = durationSeconds(value?.longBreakSeconds, value?.longBreakMinutes, DEFAULT_POMODORO_SETTINGS.longBreakMinutes, 120);
  return {
    workMinutes: workSeconds / 60,
    shortBreakMinutes: shortBreakSeconds / 60,
    longBreakMinutes: longBreakSeconds / 60,
    workSeconds,
    shortBreakSeconds,
    longBreakSeconds,
    cyclesBeforeLongBreak: number(value?.cyclesBeforeLongBreak, DEFAULT_POMODORO_SETTINGS.cyclesBeforeLongBreak, 0, 12),
  };
}

export function durationForPhase(settings: PomodoroSettings, phase: PomodoroPhase): number {
  const clean = normalizePomodoroSettings(settings);
  const seconds = phase === "work" ? clean.workSeconds : phase === "shortBreak" ? clean.shortBreakSeconds : clean.longBreakSeconds;
  return (seconds ?? 0) * 1_000;
}

export function createPomodoroTimer(settings: PomodoroSettings = DEFAULT_POMODORO_SETTINGS, updatedAt = Date.now()): PomodoroTimerState {
  const durationMs = durationForPhase(settings, "work");
  return { status: "idle", phase: "work", completedWorkCycles: 0, durationMs, phaseDurationMs: durationMs, updatedAt };
}

export function startSession(
  settings: PomodoroSettings,
  now = Date.now(),
  link: { linkedEventId?: string; courseId?: string } = {},
): PomodoroTimerState {
  const durationMs = durationForPhase(settings, "work");
  return { status: "running", phase: "work", completedWorkCycles: 0, startedAt: now, durationMs, phaseDurationMs: durationMs, updatedAt: now, ...link };
}

export function remainingTime(state: PomodoroTimerState, now = Date.now()): number {
  if (state.status === "idle") return Math.max(0, state.phaseDurationMs ?? state.durationMs);
  if (state.status === "paused") return Math.max(0, state.pausedRemainingMs ?? state.durationMs);
  return Math.max(0, state.durationMs - Math.max(0, now - (state.startedAt ?? now)));
}

export function pause(state: PomodoroTimerState, now = Date.now()): PomodoroTimerState {
  if (state.status !== "running") return state;
  const pausedRemainingMs = remainingTime(state, now);
  return { ...state, status: "paused", startedAt: undefined, durationMs: pausedRemainingMs, pausedRemainingMs, updatedAt: now };
}

export function resume(state: PomodoroTimerState, now = Date.now()): PomodoroTimerState {
  if (state.status !== "paused") return state;
  const durationMs = Math.max(0, state.pausedRemainingMs ?? state.durationMs);
  return { ...state, status: "running", startedAt: now, durationMs, pausedRemainingMs: undefined, updatedAt: now };
}

export function skip(state: PomodoroTimerState, settings: PomodoroSettings, now = Date.now()): PomodoroTimerState {
  if (state.status === "idle") return startSession(settings, now, { linkedEventId: state.linkedEventId, courseId: state.courseId });
  return nextPhase(state, settings, now, false);
}

export function tick(state: PomodoroTimerState, settings: PomodoroSettings, now = Date.now()): PomodoroTickResult {
  if (state.status !== "running") return { state, remainingMs: remainingTime(state, now), completed: [] };
  const clean = normalizePomodoroSettings(settings);
  // A fully disabled timer is a valid configuration. Keep it idle instead of
  // spinning through zero-length phases and manufacturing completed sessions.
  if ((clean.workSeconds ?? 0) === 0 && (clean.shortBreakSeconds ?? 0) === 0 && (clean.longBreakSeconds ?? 0) === 0) {
    const idle: PomodoroTimerState = {
      ...state,
      status: "idle",
      startedAt: undefined,
      pausedRemainingMs: undefined,
      durationMs: 0,
      phaseDurationMs: 0,
      updatedAt: now,
    };
    return { state: idle, remainingMs: 0, completed: [] };
  }
  let current = state;
  const completed: CompletedPomodoroPhase[] = [];
  for (let transitions = 0; transitions < 32 && remainingTime(current, now) <= 0; transitions++) {
    const endedAt = (current.startedAt ?? now) + current.durationMs;
    if (current.phase === "work") {
      completed.push({
        completedAt: endedAt,
        durationMinutes: Math.round(current.phaseDurationMs / 60_000),
        ...(current.linkedEventId ? { linkedEventId: current.linkedEventId } : {}),
        ...(current.courseId ? { courseId: current.courseId } : {}),
      });
    }
    current = nextPhase(current, settings, endedAt, current.phase === "work");
  }
  return { state: current, remainingMs: remainingTime(current, now), completed };
}

function nextPhase(state: PomodoroTimerState, settings: PomodoroSettings, startedAt: number, completedWork: boolean): PomodoroTimerState {
  const completedWorkCycles = state.completedWorkCycles + (completedWork ? 1 : 0);
  const cyclesBeforeLongBreak = normalizePomodoroSettings(settings).cyclesBeforeLongBreak;
  const phase: PomodoroPhase = state.phase === "work"
    ? completedWorkCycles > 0 && cyclesBeforeLongBreak > 0 && completedWorkCycles % cyclesBeforeLongBreak === 0
      ? "longBreak"
      : "shortBreak"
    : "work";
  const durationMs = durationForPhase(settings, phase);
  return {
    ...state,
    status: "running",
    phase,
    completedWorkCycles,
    startedAt,
    durationMs,
    phaseDurationMs: durationMs,
    pausedRemainingMs: undefined,
    updatedAt: startedAt,
  };
}
