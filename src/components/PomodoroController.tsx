import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { useStore } from "../lib/store";
import { remainingTime, tick } from "../lib/pomodoro";
import {
  cancelPomodoroCheckpointNotification,
  cancelPomodoroCompletionNotification,
  schedulePomodoroCheckpointNotification,
  schedulePomodoroCompletionNotification,
} from "../lib/notify";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { XP_POMODORO } from "../lib/xp";
import { reportXpEvent, semesterBoundsForItems, semesterKeyForCourse } from "../lib/leaderboard";
import { leaderboardCategoryKeyForCourse } from "../lib/courseCategory";
import { flushPomodoroTimerToNative } from "../lib/widgetBridge";

/** Owns a session for the entire app lifetime, not just while a timer sheet is mounted. */
export default function PomodoroController({ ready }: { ready: boolean }) {
  const t = useT();
  const status = useStore((state) => state.pomodoroTimer.status);
  const startedAt = useStore((state) => state.pomodoroTimer.startedAt);
  const durationMs = useStore((state) => state.pomodoroTimer.durationMs);
  const phase = useStore((state) => state.pomodoroTimer.phase);

  useEffect(() => {
    if (!ready || status !== "running") return;
    let advancing = false;
    let disposed = false;
    let timeout: number | null = null;
    const advance = () => {
      if (disposed || advancing) return;
      const state = useStore.getState();
      if (state.pomodoroTimer.status !== "running") return;
      advancing = true;
      try {
        const result = tick(state.pomodoroTimer, state.pomodoroSettings, Date.now());
        if (result.state !== state.pomodoroTimer) {
          state.setPomodoroTimer(result.state);
          void flushPomodoroTimerToNative();
        }
        for (const completed of result.completed) {
          state.addPomodoroSession(completed);
          const course = completed.courseId ? state.courses.find((candidate) => candidate.id === completed.courseId) : undefined;
          void reportXpEvent({
            source: "pomodoro",
            action: "completed",
            itemId: `pomodoro:${completed.completedAt}`,
            timestamp: completed.completedAt,
            amount: XP_POMODORO,
            ...(leaderboardCategoryKeyForCourse(course) ? { categoryKey: leaderboardCategoryKeyForCourse(course)! } : {}),
            ...(course ? { semesterKey: semesterKeyForCourse(course) } : {}),
            ...(course ? semesterBoundsForItems(course.id, state.courseItems) : {}),
          }).catch(() => {});
        }
        if (result.completed.length) haptics.success();
      } finally {
        advancing = false;
      }
    };

    const schedule = () => {
      if (disposed) return;
      const current = useStore.getState().pomodoroTimer;
      if (current.status !== "running") return;
      // The state machine only changes at a phase boundary. Avoid polling the
      // store every second; the visible clock has its own shared, UI-only tick.
      const delay = Math.max(100, remainingTime(current, Date.now()) + 50);
      timeout = window.setTimeout(() => {
        timeout = null;
        advance();
        schedule();
      }, delay);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (timeout !== null) {
        window.clearTimeout(timeout);
        timeout = null;
      }
      advance();
      schedule();
    };

    advance();
    schedule();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      disposed = true;
      if (timeout !== null) window.clearTimeout(timeout);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [ready, status]);

  useEffect(() => {
    if (!ready || status !== "running" || !startedAt) {
      void cancelPomodoroCompletionNotification();
      void cancelPomodoroCheckpointNotification();
      return;
    }
    // Native shells own this through the Live Activity / foreground service. The
    // browser keeps the lightweight local-notification fallback.
    if (Capacitor.isNativePlatform()) return;
    const work = phase === "work";
    void schedulePomodoroCompletionNotification(
      startedAt + durationMs,
      work ? t("pomodoro.workDoneTitle") : t("pomodoro.breakDoneTitle"),
      work ? t("pomodoro.workDoneBody") : t("pomodoro.breakDoneBody"),
    );
    const halfwayAt = startedAt + durationMs / 2;
    const minutesLeft = Math.max(1, Math.round(durationMs / 2 / 60_000));
    void schedulePomodoroCheckpointNotification(halfwayAt, t("pomodoro.halfwayTitle"), t("pomodoro.halfwayBody", { n: minutesLeft }));
  }, [durationMs, phase, ready, startedAt, status, t]);

  return null;
}
