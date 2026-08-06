import { useStore } from "../lib/store";
import type { PomodoroSettings as PomodoroSettingsType } from "../lib/types";
import { useT } from "../lib/useT";

export const POMODORO_SETTINGS_FIELDS: Array<{ key: keyof PomodoroSettingsType; label: string; min: number; max: number }> = [
  { key: "workMinutes", label: "pomodoro.workMinutes", min: 1, max: 180 },
  { key: "shortBreakMinutes", label: "pomodoro.shortBreakMinutes", min: 1, max: 60 },
  { key: "longBreakMinutes", label: "pomodoro.longBreakMinutes", min: 1, max: 120 },
  { key: "cyclesBeforeLongBreak", label: "pomodoro.cyclesBeforeLongBreak", min: 1, max: 12 },
];

export default function PomodoroSettings() {
  const t = useT();
  const settings = useStore((state) => state.pomodoroSettings);
  const setSettings = useStore((state) => state.setPomodoroSettings);
  return (
    <div className="glass rounded-3xl p-4 space-y-4">
      <div>
        <div className="text-[14px] font-semibold">{t("pomodoro.settingsTitle")}</div>
        <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("pomodoro.settingsSub")}</div>
      </div>
      <div className="grid grid-cols-2 gap-3" data-tour="tour-pomodoro-session-length">
        {POMODORO_SETTINGS_FIELDS.map((field) => (
          <label key={field.key} className="min-w-0">
            <span className="block text-[11.5px] font-medium leading-snug mb-1.5">{t(field.label)}</span>
            <input type="number" min={field.min} max={field.max} value={settings[field.key]} onChange={(event) => setSettings({ [field.key]: Number(event.target.value) })} className="input" />
          </label>
        ))}
      </div>
    </div>
  );
}
