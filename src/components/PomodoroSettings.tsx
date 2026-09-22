import { useEffect, useMemo, useState } from "react";
import { useStore } from "../lib/store";
import { formatPomodoroDurationInput, parsePomodoroDuration } from "../lib/pomodoro";
import type { PomodoroSettings as PomodoroSettingsType } from "../lib/types";
import { useT } from "../lib/useT";

type DurationField = {
  key: "workSeconds" | "shortBreakSeconds" | "longBreakSeconds";
  legacyKey: "workMinutes" | "shortBreakMinutes" | "longBreakMinutes";
  label: string;
  maxMinutes: number;
};

export const POMODORO_DURATION_FIELDS: DurationField[] = [
  { key: "workSeconds", legacyKey: "workMinutes", label: "pomodoro.workMinutes", maxMinutes: 180 },
  { key: "shortBreakSeconds", legacyKey: "shortBreakMinutes", label: "pomodoro.shortBreakMinutes", maxMinutes: 60 },
  { key: "longBreakSeconds", legacyKey: "longBreakMinutes", label: "pomodoro.longBreakMinutes", maxMinutes: 120 },
];

const canonicalDuration = (settings: PomodoroSettingsType, field: DurationField) => {
  const seconds = settings[field.key];
  if (typeof seconds === "number" && Number.isFinite(seconds)) return seconds;
  return Number(settings[field.legacyKey] || 0) * 60;
};

export function PomodoroSettingsFields({ className = "" }: { className?: string }) {
  const t = useT();
  const settings = useStore((state) => state.pomodoroSettings);
  const setSettings = useStore((state) => state.setPomodoroSettings);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [cycleDraft, setCycleDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const durationValues = useMemo(
    () => Object.fromEntries(POMODORO_DURATION_FIELDS.map((field) => [field.key, canonicalDuration(settings, field)])),
    [settings],
  );

  useEffect(() => {
    if (editing) return;
    setDrafts(Object.fromEntries(POMODORO_DURATION_FIELDS.map((field) => [
      field.key,
      formatPomodoroDurationInput(durationValues[field.key]),
    ])));
    setCycleDraft(String(settings.cyclesBeforeLongBreak));
  }, [durationValues, editing, settings.cyclesBeforeLongBreak]);

  const commitDuration = (field: DurationField, raw: string) => {
    const seconds = parsePomodoroDuration(raw, field.maxMinutes);
    if (seconds === null) {
      setDrafts((current) => ({ ...current, [field.key]: formatPomodoroDurationInput(durationValues[field.key]) }));
      setEditing(null);
      return;
    }
    setSettings({
      [field.key]: seconds,
      [field.legacyKey]: seconds / 60,
    } as Partial<PomodoroSettingsType>);
    setDrafts((current) => ({ ...current, [field.key]: formatPomodoroDurationInput(seconds) }));
    setEditing(null);
  };

  const commitCycles = (raw: string) => {
    const cycles = Number(raw);
    if (!Number.isFinite(cycles)) {
      setCycleDraft(String(settings.cyclesBeforeLongBreak));
    } else {
      const normalized = Math.max(0, Math.min(12, Math.round(cycles)));
      setSettings({ cyclesBeforeLongBreak: normalized });
      setCycleDraft(String(normalized));
    }
    setEditing(null);
  };

  return (
    <div className={`grid grid-cols-2 gap-3 ${className}`} data-tour="tour-pomodoro-session-length">
      {POMODORO_DURATION_FIELDS.map((field) => (
        <label key={field.key} className="min-w-0">
          <span className="block text-[11.5px] font-medium leading-snug mb-1.5">{t(field.label)}</span>
          <input
            type="text"
            inputMode="decimal"
            value={drafts[field.key] ?? formatPomodoroDurationInput(durationValues[field.key])}
            onFocus={() => setEditing(field.key)}
            onChange={(event) => setDrafts((current) => ({ ...current, [field.key]: event.target.value }))}
            onBlur={(event) => commitDuration(field, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitDuration(field, event.currentTarget.value);
                event.currentTarget.blur();
              }
            }}
            aria-label={t(field.label)}
            className="input"
          />
        </label>
      ))}
      <label className="min-w-0">
        <span className="block text-[11.5px] font-medium leading-snug mb-1.5">{t("pomodoro.cyclesBeforeLongBreak")}</span>
        <input
          type="number"
          min={0}
          max={12}
          value={cycleDraft || String(settings.cyclesBeforeLongBreak)}
          onFocus={() => setEditing("cyclesBeforeLongBreak")}
          onChange={(event) => setCycleDraft(event.target.value)}
          onBlur={(event) => commitCycles(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitCycles(event.currentTarget.value);
              event.currentTarget.blur();
            }
          }}
          aria-label={t("pomodoro.cyclesBeforeLongBreak")}
          className="input"
        />
      </label>
      <p className="col-span-2 text-[11px]" style={{ color: "var(--text-dim)" }}>
        Type minutes directly, or use <code>2.5</code>, <code>2:30</code>, or <code>150s</code> for exact durations.
      </p>
    </div>
  );
}

export default function PomodoroSettings() {
  const t = useT();
  return (
    <div className="glass rounded-3xl p-4 space-y-4">
      <div>
        <div className="text-[14px] font-semibold">{t("pomodoro.settingsTitle")}</div>
        <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("pomodoro.settingsSub")}</div>
      </div>
      <PomodoroSettingsFields />
    </div>
  );
}
