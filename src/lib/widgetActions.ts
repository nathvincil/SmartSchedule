import {
  createPomodoroTimer,
  durationForPhase,
  pause,
  remainingTime,
  resume,
  skip,
  startSession,
  tick,
} from "./pomodoro";
import type { PomodoroSettings, PomodoroTimerState } from "./types";

export type NativeWidgetFocusActionType =
  | "startFocus"
  | "toggleFocusPause"
  | "skipFocus"
  | "resetFocus"
  | "completeFocus";

export interface NativeWidgetAction {
  type?: string;
  at?: number;
}

export type WidgetFocusActionResolution =
  | { status: "none" }
  | { status: "already-running" | "stale"; actionAt: number; actionType: NativeWidgetFocusActionType }
  | {
    status: "started" | "paused" | "resumed" | "skipped" | "reset" | "completed";
    actionAt: number;
    actionType: NativeWidgetFocusActionType;
    timer: PomodoroTimerState;
  };

const ACTION_EXPIRY_GRACE_MS = 5 * 60_000;
const FOCUS_ACTION_TYPES = new Set<NativeWidgetFocusActionType>([
  "startFocus",
  "toggleFocusPause",
  "skipFocus",
  "resetFocus",
  "completeFocus",
]);

function isFocusActionType(value: string): value is NativeWidgetFocusActionType {
  return FOCUS_ACTION_TYPES.has(value as NativeWidgetFocusActionType);
}

/** Replay native widget controls against the app's canonical timer state. */
export function resolveWidgetFocusAction(args: {
  actions?: NativeWidgetAction[];
  currentTimer: PomodoroTimerState;
  settings: PomodoroSettings;
  now?: number;
}): WidgetFocusActionResolution {
  const now = Number.isFinite(args.now) ? Number(args.now) : Date.now();
  const actions = (args.actions || [])
    .map((action, index) => ({ type: String(action?.type || ""), at: Number(action?.at), index }))
    .filter((action): action is { type: NativeWidgetFocusActionType; at: number; index: number } => (
      isFocusActionType(action.type) && Number.isFinite(action.at) && action.at > 0
    ))
    .sort((first, second) => first.at - second.at || first.index - second.index);

  if (!actions.length) return { status: "none" };

  // Native controls optimistically write the resulting timer with the exact
  // action timestamp before queueing the command. If that snapshot has already
  // reached the app through a lifecycle sync, replay only commands after the
  // matching revision. This prevents toggle/skip/reset from being applied
  // twice while still allowing a fresh app timer to consume older commands.
  const currentRevision = Number(args.currentTimer.updatedAt);
  const acknowledgedIndex = Number.isFinite(currentRevision)
    ? actions.reduce((matched, action, index) => action.at === currentRevision ? index : matched, -1)
    : -1;
  const pendingActions = acknowledgedIndex >= 0 ? actions.slice(acknowledgedIndex + 1) : actions;
  if (!pendingActions.length) return { status: "none" };

  let timer = args.currentTimer;
  let resolution: WidgetFocusActionResolution = { status: "none" };
  for (const action of pendingActions) {
    const actionAt = action.at;
    const appliedAt = Math.min(actionAt, now);

    // Android advances an expired native session itself so its widget and
    // foreground notification never render a negative countdown. Replay that
    // exact boundary through the shared state machine when the web app next
    // hydrates, rather than treating it as a separate timer implementation.
    if (action.type === "completeFocus") {
      if (timer.status === "running" && remainingTime(timer, appliedAt) <= 0) {
        timer = tick(timer, args.settings, appliedAt).state;
        resolution = { status: "completed", actionAt, actionType: action.type, timer };
      }
      continue;
    }

    if (action.type === "startFocus") {
      if (timer.status === "running" && remainingTime(timer, appliedAt) > 0) {
        resolution = { status: "already-running", actionAt, actionType: action.type };
        continue;
      }
      const workDuration = durationForPhase(args.settings, "work");
      if (now - actionAt > workDuration + ACTION_EXPIRY_GRACE_MS) {
        resolution = { status: "stale", actionAt, actionType: action.type };
        continue;
      }
      timer = startSession(args.settings, appliedAt);
      resolution = { status: "started", actionAt, actionType: action.type, timer };
      continue;
    }

    if (action.type === "toggleFocusPause") {
      if (timer.status === "running" && remainingTime(timer, appliedAt) > 0) {
        timer = pause(timer, appliedAt);
        resolution = { status: "paused", actionAt, actionType: action.type, timer };
      } else if (timer.status === "paused") {
        timer = resume(timer, appliedAt);
        resolution = { status: "resumed", actionAt, actionType: action.type, timer };
      }
      continue;
    }

    if (action.type === "skipFocus") {
      timer = skip(timer, args.settings, appliedAt);
      resolution = { status: "skipped", actionAt, actionType: action.type, timer };
      continue;
    }

    timer = createPomodoroTimer(args.settings, appliedAt);
    resolution = { status: "reset", actionAt, actionType: action.type, timer };
  }

  return resolution;
}
