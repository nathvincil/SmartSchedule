import { ACCENT_META, type Accent, type OwnedTheme } from "./themeCatalog";
import { accentUnlocked, type Tier } from "./tiers";

export const HOME_WIDGET_SETTINGS_KEY = "fasti.homeWidgets.settings.v1";
export const HOME_WIDGET_SETTINGS_EVENT = "fasti:home-widget-settings";

export type HomeWidgetKind = "upNext" | "today" | "focus" | "headsUp" | "progress";
export type HomeWidgetTheme = "app" | Accent;
export type HomeWidgetMode = "system" | "light" | "dark";

export interface HomeWidgetSettings {
  theme: HomeWidgetTheme;
  mode: HomeWidgetMode;
}

export interface HomeWidgetThemeTokens {
  id: Accent;
  label: string;
  mode: HomeWidgetMode;
  accentStart: string;
  accentEnd: string;
  lightBackground: string;
  lightSurface: string;
  lightText: string;
  lightMuted: string;
  darkBackground: string;
  darkSurface: string;
  darkText: string;
  darkMuted: string;
}

export const HOME_WIDGETS: ReadonlyArray<{
  kind: HomeWidgetKind;
  title: string;
  description: string;
  sizes: string;
}> = [
  { kind: "upNext", title: "Up Next", description: "Your next event, time, and location.", sizes: "Small / Medium" },
  { kind: "today", title: "Today", description: "A compact agenda for the day.", sizes: "Medium / Large" },
  { kind: "focus", title: "Focus Timer", description: "Start and follow a focus session.", sizes: "Small / Medium" },
  { kind: "headsUp", title: "Heads Up", description: "The reminder that matters most right now.", sizes: "Small / Medium" },
  { kind: "progress", title: "Daily Progress", description: "Tasks, focus time, and current streak.", sizes: "Small / Medium" },
] as const;

export const DEFAULT_HOME_WIDGET_SETTINGS: HomeWidgetSettings = {
  theme: "app",
  mode: "system",
};

function validMode(value: unknown): value is HomeWidgetMode {
  return value === "system" || value === "light" || value === "dark";
}

function validTheme(value: unknown): value is HomeWidgetTheme {
  return value === "app" || (typeof value === "string" && Object.prototype.hasOwnProperty.call(ACCENT_META, value));
}

export function normalizeHomeWidgetSettings(value: unknown): HomeWidgetSettings {
  const raw = value && typeof value === "object" ? value as Partial<HomeWidgetSettings> : {};
  return {
    theme: validTheme(raw.theme) ? raw.theme : DEFAULT_HOME_WIDGET_SETTINGS.theme,
    mode: validMode(raw.mode) ? raw.mode : DEFAULT_HOME_WIDGET_SETTINGS.mode,
  };
}

export function loadHomeWidgetSettings(): HomeWidgetSettings {
  if (typeof window === "undefined") return DEFAULT_HOME_WIDGET_SETTINGS;
  try {
    return normalizeHomeWidgetSettings(JSON.parse(window.localStorage.getItem(HOME_WIDGET_SETTINGS_KEY) || "null"));
  } catch {
    return DEFAULT_HOME_WIDGET_SETTINGS;
  }
}

export function saveHomeWidgetSettings(settings: HomeWidgetSettings): HomeWidgetSettings {
  const clean = normalizeHomeWidgetSettings(settings);
  if (typeof window !== "undefined") {
    try { window.localStorage.setItem(HOME_WIDGET_SETTINGS_KEY, JSON.stringify(clean)); } catch { /* storage unavailable */ }
    window.dispatchEvent(new CustomEvent(HOME_WIDGET_SETTINGS_EVENT, { detail: clean }));
  }
  return clean;
}

export function resolvedHomeWidgetAccent(args: {
  settings: HomeWidgetSettings;
  appAccent: Accent;
  tier: Tier;
  ownedThemes: readonly OwnedTheme[];
}): Accent {
  const requested = args.settings.theme === "app" ? args.appAccent : args.settings.theme;
  return accentUnlocked(requested, args.tier, args.ownedThemes) ? requested : "default";
}

export function homeWidgetThemeTokens(accent: Accent, mode: HomeWidgetMode): HomeWidgetThemeTokens {
  const meta = ACCENT_META[accent] || ACCENT_META.default;
  return {
    id: accent,
    label: meta.label,
    mode,
    accentStart: meta.colors[0],
    accentEnd: meta.colors[1],
    lightBackground: "#F7F7FC",
    lightSurface: "#FFFFFF",
    lightText: "#171720",
    lightMuted: "#696978",
    darkBackground: "#0B0B12",
    darkSurface: "#171720",
    darkText: "#F7F7FC",
    darkMuted: "#A7A7B5",
  };
}
