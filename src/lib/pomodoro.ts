import type { PomodoroPhase, PomodoroSettings, PomodoroTimerState } from "./types";

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  workMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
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

export function normalizePomodoroSettings(value?: Partial<PomodoroSettings> | null): PomodoroSettings {
  const number = (raw: unknown, fallback: number, min: number, max: number) => {
    const parsed = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.round(parsed))) : fallback;
  };
  return {
    workMinutes: number(value?.workMinutes, DEFAULT_POMODORO_SETTINGS.workMinutes, 1, 180),
    shortBreakMinutes: number(value?.shortBreakMinutes, DEFAULT_POMODORO_SETTINGS.shortBreakMinutes, 1, 60),
    longBreakMinutes: number(value?.longBreakMinutes, DEFAULT_POMODORO_SETTINGS.longBreakMinutes, 1, 120),
    cyclesBeforeLongBreak: number(value?.cyclesBeforeLongBreak, DEFAULT_POMODORO_SETTINGS.cyclesBeforeLongBreak, 1, 12),
  };
}

export function durationForPhase(settings: PomodoroSettings, phase: PomodoroPhase): number {
  const clean = normalizePomodoroSettings(settings);
  const minutes = phase === "work" ? clean.workMinutes : phase === "shortBreak" ? clean.shortBreakMinutes : clean.longBreakMinutes;
  return minutes * 60_000;
}

export function createPomodoroTimer(settings: PomodoroSettings = DEFAULT_POMODORO_SETTINGS): PomodoroTimerState {
  const durationMs = durationForPhase(settings, "work");
  return { status: "idle", phase: "work", completedWorkCycles: 0, durationMs, phaseDurationMs: durationMs };
}

export function startSession(
  settings: PomodoroSettings,
  now = Date.now(),
  link: { linkedEventId?: string; courseId?: string } = {},
): PomodoroTimerState {
  const durationMs = durationForPhase(settings, "work");
  return { status: "running", phase: "work", completedWorkCycles: 0, startedAt: now, durationMs, phaseDurationMs: durationMs, ...link };
}

export function remainingTime(state: PomodoroTimerState, now = Date.now()): number {
  if (state.status === "idle") return Math.max(0, state.phaseDurationMs || state.durationMs);
  if (state.status === "paused") return Math.max(0, state.pausedRemainingMs ?? state.durationMs);
  return Math.max(0, state.durationMs - Math.max(0, now - (state.startedAt ?? now)));
}

export function pause(state: PomodoroTimerState, now = Date.now()): PomodoroTimerState {
  if (state.status !== "running") return state;
  const pausedRemainingMs = remainingTime(state, now);
  return { ...state, status: "paused", startedAt: undefined, durationMs: pausedRemainingMs, pausedRemainingMs };
}

export function resume(state: PomodoroTimerState, now = Date.now()): PomodoroTimerState {
  if (state.status !== "paused") return state;
  const durationMs = Math.max(0, state.pausedRemainingMs ?? state.durationMs);
  return { ...state, status: "running", startedAt: now, durationMs, pausedRemainingMs: undefined };
}

export function skip(state: PomodoroTimerState, settings: PomodoroSettings, now = Date.now()): PomodoroTimerState {
  if (state.status === "idle") return startSession(settings, now, { linkedEventId: state.linkedEventId, courseId: state.courseId });
  return nextPhase(state, settings, now, false);
}

export function tick(state: PomodoroTimerState, settings: PomodoroSettings, now = Date.now()): PomodoroTickResult {
  if (state.status !== "running") return { state, remainingMs: remainingTime(state, now), completed: [] };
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
  const phase: PomodoroPhase = state.phase === "work"
    ? completedWorkCycles > 0 && completedWorkCycles % normalizePomodoroSettings(settings).cyclesBeforeLongBreak === 0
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
  };
}
