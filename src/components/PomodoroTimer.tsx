import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Coffee, Pause, Play, RotateCcw, Settings2, SkipForward, TimerReset } from "lucide-react";
import { useStore } from "../lib/store";
import { createPomodoroTimer, pause, remainingTime, resume, skip, startSession } from "../lib/pomodoro";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import { flushPomodoroTimerToNative } from "../lib/widgetBridge";
import { usePomodoroNow } from "../lib/pomodoroClock";
import { PrimaryButton, Sheet, Tap, spring } from "./ui";
import { PomodoroSettingsFields } from "./PomodoroSettings";

/** Small live ring around the launcher button so a running/paused session stays visible
 *  without opening the sheet — this is the app's only "at a glance" progress surface,
 *  since a true lock-screen-live progress bar needs a native Live Activity (iOS) or
 *  foreground-service notification (Android), outside this Capacitor bridge. */
export function PomodoroRingButton({ onOpen, size = 40 }: { onOpen: () => void; size?: number }) {
  const t = useT();
  const timer = useStore((state) => state.pomodoroTimer);
  const active = timer.status === "running" || timer.status === "paused";
  const now = usePomodoroNow(timer.status === "running");
  const isBreak = timer.phase !== "work";
  const remaining = remainingTime(timer, now);
  const progress = active && timer.phaseDurationMs > 0 ? Math.max(0, Math.min(1, 1 - remaining / timer.phaseDurationMs)) : 0;
  const r = size / 2 - 2.5;
  const c = 2 * Math.PI * r;

  return (
    <Tap
      ariaLabel={t("pomodoro.open")}
      haptic="selection"
      onClick={onOpen}
      className="relative flex items-center justify-center rounded-full shrink-0"
      style={{ width: size, height: size, background: "var(--fill)", border: "1px solid var(--card-border)" }}
    >
      {active && (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0" style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--fill-2)" strokeWidth="2.5" />
          <motion.circle
            cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={isBreak ? "#34d399" : "var(--accent)"} strokeWidth="2.5" strokeLinecap="round"
            strokeDasharray={c}
            initial={false}
            animate={{ strokeDashoffset: c * (1 - progress) }}
            transition={{ duration: 0.4, ease: "linear" }}
          />
        </svg>
      )}
      {isBreak && active ? <Coffee size={17} color="#34d399" /> : <TimerReset size={17} color={active ? "var(--accent-soft)" : "var(--text-dim)"} />}
      {timer.status === "paused" && (
        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full" style={{ background: "#ffb454", border: "1.5px solid var(--bg, var(--card))" }} aria-hidden="true" />
      )}
    </Tap>
  );
}

export default function PomodoroTimer({ open, onClose, linkedEventId, courseId, inline = false }: { open: boolean; onClose: () => void; linkedEventId?: string; courseId?: string; inline?: boolean }) {
  const t = useT();
  const settings = useStore((state) => state.pomodoroSettings);
  const timer = useStore((state) => state.pomodoroTimer);
  const setTimer = useStore((state) => state.setPomodoroTimer);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    void flushPomodoroTimerToNative();
  }, [settings]);

  useEffect(() => {
    if (timer.status === "idle") setTimer(createPomodoroTimer(settings, Date.now()));
  }, [settings, timer.status, setTimer]);

  const now = usePomodoroNow(timer.status === "running");

  const remaining = remainingTime(timer, now);
  const label = timer.phase === "work" ? t("pomodoro.work") : timer.phase === "shortBreak" ? t("pomodoro.shortBreak") : t("pomodoro.longBreak");
  const clock = useMemo(() => {
    const seconds = Math.max(0, Math.ceil(remaining / 1000));
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }, [remaining]);
  const progress = timer.phaseDurationMs > 0 ? Math.max(0, Math.min(1, 1 - remaining / timer.phaseDurationMs)) : 0;

  const begin = () => {
    const timestamp = Date.now();
    setTimer(startSession(settings, timestamp, { linkedEventId, courseId }));
    void flushPomodoroTimerToNative();
    haptics.success();
  };
  const toggle = () => {
    const timestamp = Date.now();
    setTimer(timer.status === "paused" ? resume(timer, timestamp) : pause(timer, timestamp));
    void flushPomodoroTimerToNative();
    haptics.selection();
  };
  const skipPhase = () => {
    const timestamp = Date.now();
    setTimer(skip(timer, settings, timestamp));
    void flushPomodoroTimerToNative();
    haptics.impact("light");
  };
  const reset = () => {
    const timestamp = Date.now();
    setTimer(createPomodoroTimer(settings, timestamp));
    void flushPomodoroTimerToNative();
    haptics.warning();
  };

  const content = (
      <div className="pb-2 space-y-5 text-center">
        <div className="relative w-16 h-16 mx-auto rounded-3xl flex items-center justify-center" style={{ background: timer.phase === "work" ? "var(--grad)" : "color-mix(in srgb, #34d399 24%, var(--fill))" }}>
          {timer.phase === "work" ? <TimerReset size={29} color="#fff" /> : <Coffee size={29} color="#34d399" />}
        </div>
        <div>
          <div className="text-[12px] uppercase tracking-[0.16em] font-bold" style={{ color: "var(--accent-soft)" }}>{label}</div>
          <div className="text-[56px] leading-none font-black tracking-tight tabular-nums mt-2">{clock}</div>
          <div className="mt-4 h-2 rounded-full overflow-hidden" style={{ background: "var(--fill)" }}><div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.round(progress * 100)}%`, background: "var(--grad)" }} /></div>
          <div className="text-[12px] mt-2" style={{ color: "var(--text-dim)" }}>{t("pomodoro.cyclesDone", { n: timer.completedWorkCycles })}</div>
        </div>
        <div data-tour="tour-pomodoro-control">
          {timer.status === "idle" ? (
            <PrimaryButton onClick={begin}><span className="inline-flex items-center gap-2"><Play size={16} /> {t("pomodoro.start")}</span></PrimaryButton>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <Tap haptic="selection" onClick={toggle} className="py-3 rounded-2xl flex items-center justify-center gap-1.5 text-[13px] font-semibold" style={{ background: "var(--grad)", color: "#fff" }}>{timer.status === "paused" ? <Play size={15} /> : <Pause size={15} />}{timer.status === "paused" ? t("pomodoro.resume") : t("pomodoro.pause")}</Tap>
              <Tap haptic="light" onClick={skipPhase} className="py-3 rounded-2xl flex items-center justify-center gap-1.5 text-[13px] font-semibold" style={{ background: "var(--fill)" }}><SkipForward size={15} /> {t("pomodoro.skip")}</Tap>
              <Tap haptic="heavy" onClick={reset} className="py-3 rounded-2xl flex items-center justify-center gap-1.5 text-[13px] font-semibold" style={{ background: "rgba(255,80,80,0.1)", color: "#ff8f9b" }}><RotateCcw size={15} /> {t("pomodoro.reset")}</Tap>
            </div>
          )}
        </div>

        <div className="text-left">
          <Tap
            haptic="selection"
            ariaLabel={t("pomodoro.editSettings")}
            onClick={() => setSettingsOpen((v) => !v)}
            className="w-full flex items-center gap-2 py-2.5 px-1 rounded-xl"
          >
            <Settings2 size={15} color="var(--text-dim)" />
            <span className="text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("pomodoro.editSettings")}</span>
            <motion.span className="ml-auto" animate={{ rotate: settingsOpen ? 180 : 0 }} transition={spring}>
              <ChevronDown size={16} color="var(--text-dim)" />
            </motion.span>
          </Tap>
          <AnimatePresence initial={false}>
            {settingsOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={spring}
                className="overflow-hidden"
              >
                <PomodoroSettingsFields className="pt-1 pb-2 px-1" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
  );
  if (inline) return <div className="glass rounded-3xl p-4" data-tour="tour-pomodoro-inline"><h3 className="mb-3 text-[17px] font-bold">{t("pomodoro.title")}</h3>{content}</div>;
  return <Sheet open={open} onClose={onClose} title={t("pomodoro.title")}>{content}</Sheet>;
}
