import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Capacitor } from "@capacitor/core";
import {
  BellRing,
  CalendarDays,
  CalendarClock,
  Check,
  LockKeyhole,
  Moon,
  Smartphone,
  Sun,
  Target,
  TimerReset,
  type LucideIcon,
} from "lucide-react";
import {
  DEFAULT_HOME_WIDGET_SETTINGS,
  HOME_WIDGET_SETTINGS_EVENT,
  HOME_WIDGETS,
  homeWidgetThemeTokens,
  loadHomeWidgetSettings,
  resolvedHomeWidgetAccent,
  saveHomeWidgetSettings,
  type HomeWidgetKind,
  type HomeWidgetMode,
  type HomeWidgetSettings as HomeWidgetSettingsValue,
  type HomeWidgetTheme,
} from "../lib/homeWidgets";
import { setLockScreenWidgetsEnabled, syncWidgetSnapshot } from "../lib/widgetBridge";
import { useStore } from "../lib/store";
import { ALL_ACCENTS, ACCENT_META, accentUnlocked, type Accent, type OwnedTheme, type Tier } from "../lib/tiers";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { checkNotifications, requestNotifications, type PermState } from "../lib/permissions";
import { Tap, spring } from "./ui";

type Props = {
  appAccent: Accent;
  tier: Tier;
  ownedThemes: readonly OwnedTheme[];
};

const WIDGET_ICONS: Record<HomeWidgetKind, LucideIcon> = {
  upNext: CalendarClock,
  today: CalendarDays,
  focus: TimerReset,
  headsUp: BellRing,
  progress: Target,
};

function previewCopy(kind: HomeWidgetKind, t: (key: string, vars?: Record<string, string | number>) => string) {
  if (kind === "upNext") return { eyebrow: `${t("ui.upNext")} · 2:30 PM`, title: t("ui.designReview"), meta: "Studio · 45 min" };
  if (kind === "today") return { eyebrow: `${t("ui.today")} · 4 EVENTS`, title: t("ui.classFocusGym"), meta: t("ui.nextAt", { time: "10:30 AM" }) };
  if (kind === "focus") return { eyebrow: t("ui.focus"), title: "25:00", meta: t("ui.readyWhenYouAre") };
  if (kind === "headsUp") return { eyebrow: t("ui.headsUp"), title: t("ui.leaveBy", { time: "9:42" }), meta: t("ui.byTransit", { minutes: 12 }) };
  return { eyebrow: t("ui.dailyProgress"), title: "3 of 5 complete", meta: t("ui.focusMinStreak", { minutes: 50, days: 6 }) };
}

export default function HomeWidgetSettings({ appAccent, tier, ownedThemes }: Props) {
  const t = useT();
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  const [settings, setSettings] = useState<HomeWidgetSettingsValue>(() => loadHomeWidgetSettings());
  const [lockScreenNotificationPermission, setLockScreenNotificationPermission] = useState<PermState | null>(null);
  const lockScreenWidgetsEnabled = useStore((state) => state.lockScreenWidgetsEnabled);
  const setLockScreenWidgets = useStore((state) => state.setLockScreenWidgetsEnabled);
  const eventLiveActivityEnabled = useStore((state) => state.eventLiveActivityEnabled);
  const setEventLiveActivityEnabled = useStore((state) => state.setEventLiveActivityEnabled);
  const eventWeekdaysEnabled = useStore((state) => state.eventLiveActivityWeekdaysEnabled);
  const eventWeekendsEnabled = useStore((state) => state.eventLiveActivityWeekendsEnabled);
  const setEventLiveActivityDays = useStore((state) => state.setEventLiveActivityDays);
  const unlockedAccents = useMemo(
    () => ALL_ACCENTS.filter((candidate) => accentUnlocked(candidate, tier, ownedThemes)),
    [tier, ownedThemes],
  );
  const resolvedAccent = resolvedHomeWidgetAccent({ settings, appAccent, tier, ownedThemes });
  const tokens = homeWidgetThemeTokens(resolvedAccent, settings.mode);
  const previewDark = settings.mode === "dark" || (settings.mode === "system" && document.documentElement.classList.contains("dark"));

  useEffect(() => {
    const onSettings = (event: Event) => {
      setSettings((event as CustomEvent<HomeWidgetSettingsValue>).detail || loadHomeWidgetSettings());
    };
    window.addEventListener(HOME_WIDGET_SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(HOME_WIDGET_SETTINGS_EVENT, onSettings);
  }, []);

  useEffect(() => {
    if (!isAndroid) return;
    let active = true;
    void checkNotifications().then((permission) => {
      if (active) setLockScreenNotificationPermission(permission);
    });
    return () => { active = false; };
  }, [isAndroid]);

  useEffect(() => {
    if (settings.theme === "app") return;
    if (unlockedAccents.includes(settings.theme)) return;
    const clean = saveHomeWidgetSettings({ ...settings, theme: "app" });
    setSettings(clean);
  }, [settings, unlockedAccents]);

  const update = (patch: Partial<HomeWidgetSettingsValue>) => {
    const next = saveHomeWidgetSettings({ ...settings, ...patch });
    setSettings(next);
    haptics.selection();
    void syncWidgetSnapshot(true);
  };

  const background = previewDark ? tokens.darkBackground : tokens.lightBackground;
  const surface = previewDark ? tokens.darkSurface : tokens.lightSurface;
  const text = previewDark ? tokens.darkText : tokens.lightText;
  const muted = previewDark ? tokens.darkMuted : tokens.lightMuted;

  return (
    <div className="glass rounded-3xl overflow-hidden">
      <div className="p-4 pb-3">
        <div className="text-[14px] font-semibold">Widgets at a glance</div>
        <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
          {t("ui.widgetsAtGlanceBody")}
        </div>
      </div>

      <div className="flex gap-2.5 overflow-x-auto px-4 pb-4 snap-x" style={{ scrollbarWidth: "none" }}>
        {HOME_WIDGETS.map((widget) => {
          const Icon = WIDGET_ICONS[widget.kind];
          const copy = previewCopy(widget.kind, t);
          return (
            <motion.div
              key={widget.kind}
              className="shrink-0 w-[204px] min-h-[126px] rounded-2xl p-3.5 snap-start border"
              style={{ background, borderColor: previewDark ? "rgba(255,255,255,.1)" : "rgba(23,23,32,.08)", color: text }}
              whileTap={{ scale: 0.985 }}
              transition={spring}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="w-8 h-8 rounded-xl grid place-items-center" style={{ background: `linear-gradient(135deg, ${tokens.accentStart}, ${tokens.accentEnd})` }}>
                  <Icon size={17} color="#fff" strokeWidth={2.2} />
                </div>
                <span className="text-[10px] font-semibold" style={{ color: muted }}>{widget.sizes}</span>
              </div>
              <div className="mt-3 text-[9px] font-bold tracking-[0.12em]" style={{ color: tokens.accentStart }}>{copy.eyebrow}</div>
              <div className="mt-1 text-[16px] font-bold leading-tight line-clamp-1">{copy.title}</div>
              <div className="mt-1 text-[11px] line-clamp-1" style={{ color: muted }}>{copy.meta}</div>
            </motion.div>
          );
        })}
      </div>

      <div className="px-4 py-4 border-t" style={{ borderColor: "var(--border)" }}>
        <div className="flex items-center gap-3 pb-4 mb-4 border-b" style={{ borderColor: "var(--border)" }}>
          <LockKeyhole size={18} color="var(--accent-soft)" className="shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold">{isAndroid ? "Lock Screen glance & widgets" : "Lock Screen widgets & Live Activities"}</div>
            <div className="text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
              {isAndroid
                ? (lockScreenWidgetsEnabled ? "A quiet current/next event and active timer can appear on your Lock Screen. Widget availability depends on your Android device." : "Fasti Lock Screen notifications and timers are hidden.")
                : (lockScreenWidgetsEnabled ? "Fasti may show native widgets and timers." : "Native widgets and timers are hidden.")}
            </div>
          </div>
          <button
            type="button"
            aria-label={lockScreenWidgetsEnabled ? "Turn off Lock Screen widgets" : "Turn on Lock Screen widgets"}
            aria-pressed={lockScreenWidgetsEnabled}
            onClick={() => {
              const next = !lockScreenWidgetsEnabled;
              setLockScreenWidgets(next);
              void setLockScreenWidgetsEnabled(next);
              haptics.selection();
            }}
            className="shrink-0 rounded-full p-0.5"
            style={{ width: 46, height: 28, background: lockScreenWidgetsEnabled ? "var(--grad)" : "var(--fill-2)" }}
          >
            <motion.div className="rounded-full bg-white" style={{ width: 24, height: 24 }} animate={{ x: lockScreenWidgetsEnabled ? 18 : 0 }} transition={spring} />
          </button>
        </div>
        <div className="rounded-2xl p-3.5 mb-4" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: lockScreenWidgetsEnabled ? 1 : 0.55 }}>
          <div className="text-[12px] font-semibold">Up Next Lock Screen card</div>
          <div className="text-[11px] mt-0.5 mb-2.5 leading-snug" style={{ color: "var(--text-dim)" }}>
            {isAndroid
              ? "Show the current or next event, time remaining, location, and previous/next controls. Android shows this as a silent notification on your Lock Screen."
              : "Show your next class or event on the Lock Screen, and choose which days it can appear."}
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Show Up Next Lock Screen card"
            aria-checked={eventLiveActivityEnabled}
            disabled={!lockScreenWidgetsEnabled}
            onClick={() => {
              if (isAndroid && !eventLiveActivityEnabled && lockScreenNotificationPermission !== "granted") {
                void requestNotifications({ requestExactAlarm: false }).then((permission) => {
                  setLockScreenNotificationPermission(permission);
                  if (permission !== "granted") {
                    haptics.warning();
                    return;
                  }
                  setEventLiveActivityEnabled(true);
                  void syncWidgetSnapshot(true);
                  haptics.success();
                });
                return;
              }
              setEventLiveActivityEnabled(!eventLiveActivityEnabled);
              void syncWidgetSnapshot(true);
              haptics.selection();
            }}
            className="w-full min-h-11 rounded-xl px-3 mb-2 flex items-center justify-between gap-3 text-[12px] font-semibold disabled:cursor-not-allowed"
            style={{ background: "var(--surface)", border: "1px solid var(--card-border)" }}
          >
            <span>Show Up Next card</span>
            <span className="w-8 h-[19px] rounded-full p-0.5 shrink-0" style={{ background: eventLiveActivityEnabled ? "var(--grad)" : "var(--fill-2)" }}>
              <motion.span className="block w-[15px] h-[15px] rounded-full bg-white" animate={{ x: eventLiveActivityEnabled ? 11 : 0 }} transition={spring} />
            </span>
          </button>
          {isAndroid && lockScreenWidgetsEnabled && (eventLiveActivityEnabled || lockScreenNotificationPermission === "denied") && lockScreenNotificationPermission !== "granted" && (
            <div className="mb-2 rounded-xl px-3 py-2.5 flex items-center justify-between gap-3" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--surface))", border: "1px solid var(--card-border)" }}>
              <span className="min-w-0 text-[11px] leading-snug" style={{ color: "var(--text-dim)" }}>
                Allow Fasti notifications to show this card on Android’s Lock Screen.
              </span>
              <button
                type="button"
                className="shrink-0 rounded-lg px-3 py-2 text-[11px] font-semibold"
                style={{ background: "var(--grad)", color: "#fff" }}
                onClick={() => {
                  void requestNotifications({ requestExactAlarm: false }).then((permission) => {
                    setLockScreenNotificationPermission(permission);
                    if (permission === "granted") {
                      setEventLiveActivityEnabled(true);
                      void syncWidgetSnapshot(true);
                      haptics.success();
                    } else haptics.warning();
                  });
                }}
              >
                Allow
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2" style={{ opacity: eventLiveActivityEnabled ? 1 : 0.55 }}>
            {([
              { key: "weekdays" as const, label: "Weekdays", enabled: eventWeekdaysEnabled },
              { key: "weekends" as const, label: "Weekends", enabled: eventWeekendsEnabled },
            ]).map((option) => (
              <button
                key={option.key}
                type="button"
                role="switch"
                aria-label={`Show Lock Screen card on ${option.label.toLowerCase()}`}
                aria-checked={option.enabled}
                disabled={!lockScreenWidgetsEnabled || !eventLiveActivityEnabled}
                onClick={() => {
                  setEventLiveActivityDays({ [option.key]: !option.enabled });
                  void syncWidgetSnapshot(true);
                  haptics.selection();
                }}
                className="min-w-0 rounded-xl px-2.5 py-2.5 flex items-center justify-between gap-2 text-[11.5px] font-medium disabled:cursor-not-allowed"
                style={{ background: "var(--surface)", border: "1px solid var(--card-border)" }}
              >
                <span className="truncate">{option.label}</span>
                <span className="w-8 h-[19px] rounded-full p-0.5 shrink-0" style={{ background: option.enabled ? "var(--grad)" : "var(--fill-2)" }}>
                  <motion.span className="block w-[15px] h-[15px] rounded-full bg-white" animate={{ x: option.enabled ? 11 : 0 }} transition={spring} />
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="text-[13px] font-semibold mb-2.5">{t("ui.widgetAppearance")}</div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl" style={{ background: "var(--fill)" }}>
          {(["system", "light", "dark"] as HomeWidgetMode[]).map((mode) => {
            const active = settings.mode === mode;
            const Icon = mode === "system" ? Smartphone : mode === "light" ? Sun : Moon;
            return (
              <Tap
                key={mode}
                haptic="selection"
                onClick={() => update({ mode })}
                ariaLabel={t("ui.useAppearance", { mode })}
                ariaPressed={active}
                className="relative min-h-10 rounded-xl flex items-center justify-center gap-1.5 text-[12px] font-semibold capitalize"
              >
                {active && <motion.div layoutId="widget-mode" className="absolute inset-0 rounded-xl" style={{ background: "var(--surface)" }} transition={spring} />}
                <Icon size={14} className="relative z-10" />
                <span className="relative z-10">{mode}</span>
              </Tap>
            );
          })}
        </div>

        <div className="mt-4 text-[12px] font-semibold" style={{ color: "var(--text-dim)" }}>{t("ui.theme")}</div>
        <div className="mt-2 flex gap-2.5 overflow-x-auto pb-1" style={{ scrollbarWidth: "none" }}>
          <ThemeChoice
            label={t("ui.matchApp")}
            colors={ACCENT_META[appAccent].colors}
            active={settings.theme === "app"}
            onClick={() => update({ theme: "app" })}
          />
          {unlockedAccents.map((candidate) => (
            <ThemeChoice
              key={candidate}
              label={ACCENT_META[candidate].label}
              colors={ACCENT_META[candidate].colors}
              active={settings.theme === candidate}
              onClick={() => update({ theme: candidate as HomeWidgetTheme })}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function ThemeChoice({ label, colors, active, onClick }: {
  label: string;
  colors: readonly [string, string];
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tap
      haptic="selection"
      onClick={onClick}
      className="shrink-0 w-[76px] rounded-2xl p-2 text-left border"
      style={{ borderColor: active ? colors[0] : "var(--border)", background: active ? `${colors[0]}14` : "var(--surface)" }}
      ariaLabel={`${label} widget theme`}
      ariaPressed={active}
    >
      <div className="h-8 rounded-xl relative" style={{ background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})` }}>
        {active && <span className="absolute inset-0 grid place-items-center"><Check size={16} color="#fff" strokeWidth={3} /></span>}
      </div>
      <div className="mt-1.5 text-[10px] font-semibold truncate">{label}</div>
    </Tap>
  );
}
