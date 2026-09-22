import { normalizeHexColor } from "./calendarColors";
import type {
  EventAppearance,
  EventAppearanceAngle,
  EventAppearancePattern,
  EventAppearanceScale,
  SchedEvent,
} from "./types";

export const EXTENDED_EVENT_COLORS = [
  { label: "Coral", color: "#ff6b6b" },
  { label: "Peach", color: "#ff8f70" },
  { label: "Amber", color: "#ffb454" },
  { label: "Sun", color: "#ffd166" },
  { label: "Lime", color: "#9be15d" },
  { label: "Emerald", color: "#4ade80" },
  { label: "Teal", color: "#2dd4bf" },
  { label: "Cyan", color: "#22d3ee" },
  { label: "Sky", color: "#38bdf8" },
  { label: "Azure", color: "#60a5fa" },
  { label: "Periwinkle", color: "#818cf8" },
  { label: "Lavender", color: "#a78bfa" },
  { label: "Violet", color: "#c084fc" },
  { label: "Fuchsia", color: "#e879f9" },
  { label: "Rose", color: "#fb7185" },
  { label: "Blush", color: "#fda4af" },
  { label: "Silver", color: "#94a3b8" },
  { label: "Slate", color: "#64748b" },
  { label: "Pine", color: "#0f766e" },
  { label: "Forest", color: "#166534" },
  { label: "Ochre", color: "#854d0e" },
  { label: "Rust", color: "#9a3412" },
  { label: "Berry", color: "#9f1239" },
  { label: "Navy", color: "#1e3a8a" },
] as const;

type AppearanceItem = { key: Exclude<EventAppearancePattern, "solid">; label: string };
export const EVENT_APPEARANCE_GROUPS: ReadonlyArray<{ key: string; label: string; items: ReadonlyArray<AppearanceItem> }> = [
  {
    key: "stripes",
    label: "Stripes",
    items: [{ key: "stripes", label: "Stripes" }],
  },
  {
    key: "motifs",
    label: "Motifs",
    items: [
      { key: "dots", label: "Dots" },
      { key: "waves", label: "Waves" },
      { key: "confetti", label: "Confetti" },
      { key: "stars", label: "Stars" },
      { key: "leaves", label: "Leaves" },
    ],
  },
  {
    key: "geometry",
    label: "Geometry",
    items: [
      { key: "grid", label: "Grid" },
      { key: "diamonds", label: "Diamonds" },
    ],
  },
  {
    key: "seasons",
    label: "Seasons",
    items: [
      { key: "spring", label: "Spring" },
      { key: "summer", label: "Summer" },
      { key: "autumn", label: "Autumn" },
      { key: "winter", label: "Winter" },
    ],
  },
  {
    key: "weather",
    label: "Weather",
    items: [
      { key: "sunny", label: "Sunny" },
      { key: "cloudy", label: "Cloudy" },
      { key: "rain", label: "Rain" },
      { key: "snow", label: "Snow" },
    ],
  },
];

export const EVENT_APPEARANCE_ANGLES: readonly EventAppearanceAngle[] = [0, 30, 45, 60, 90, 135];
export const EVENT_APPEARANCE_SCALES: readonly EventAppearanceScale[] = ["small", "medium", "large"];

const PATTERNS = new Set<EventAppearancePattern>([
  "solid", "stripes", "dots", "waves", "confetti", "stars", "leaves", "grid", "diamonds",
  "spring", "summer", "autumn", "winter", "sunny", "cloudy", "rain", "snow",
]);
const ANGLES = new Set<EventAppearanceAngle>(EVENT_APPEARANCE_ANGLES);
const SCALES = new Set<EventAppearanceScale>(EVENT_APPEARANCE_SCALES);

export function normalizeEventAppearance(raw: unknown): EventAppearance | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const pattern = PATTERNS.has(source.pattern as EventAppearancePattern) ? source.pattern as EventAppearancePattern : undefined;
  const angle = ANGLES.has(source.angle as EventAppearanceAngle) ? source.angle as EventAppearanceAngle : undefined;
  const scale = SCALES.has(source.scale as EventAppearanceScale) ? source.scale as EventAppearanceScale : undefined;
  const patternColor = normalizeHexColor(source.patternColor);
  if (!pattern || pattern === "solid") return undefined;
  return {
    pattern,
    angle: angle ?? 45,
    scale: scale ?? "medium",
    ...(patternColor ? { patternColor } : {}),
  };
}

export function appearancePatternLabel(pattern?: EventAppearancePattern): string {
  if (!pattern || pattern === "solid") return "Solid";
  for (const group of EVENT_APPEARANCE_GROUPS) {
    const item = group.items.find((entry) => entry.key === pattern);
    if (item) return item.label;
  }
  return "Pattern";
}

function safeColor(value: unknown, fallback: string): string {
  return normalizeHexColor(value) || normalizeHexColor(fallback) || "#7c5cff";
}

/** One color decision for every event renderer, including legacy `auto` values. */
export function resolveEventColor(event: Pick<SchedEvent, "color">, fallbackAccent: string): string {
  return normalizeHexColor(event.color) || normalizeHexColor(fallbackAccent) || fallbackAccent || "#7c5cff";
}

function tintColor(value: unknown): string {
  return `color-mix(in srgb, ${safeColor(value, "#ffffff")} 38%, transparent)`;
}

function patternSize(scale: EventAppearanceScale | undefined): string {
  if (scale === "small") return "12px 12px";
  if (scale === "large") return "30px 30px";
  return "20px 20px";
}

/** CSS for event surfaces. The gradients are intentionally subtle so titles remain readable. */
export function eventAppearanceStyle(
  event: Pick<SchedEvent, "color" | "appearance">,
  fallbackAccent: string,
): Record<string, string> {
  const appearance = normalizeEventAppearance(event.appearance);
  const accent = safeColor(event.color, fallbackAccent);
  const base: Record<string, string> = {
    backgroundColor: `color-mix(in srgb, ${accent} 26%, var(--fill))`,
  };
  if (!appearance) return base;

  const ink = tintColor(appearance.patternColor || "#ffffff");
  const size = patternSize(appearance.scale);
  const angle = appearance.angle ?? 45;
  let image = "";
  switch (appearance.pattern) {
    case "stripes":
      image = `repeating-linear-gradient(${angle}deg, ${ink} 0 7px, transparent 7px 16px)`;
      break;
    case "dots":
      image = `radial-gradient(circle, ${ink} 0 1.8px, transparent 2px)`;
      break;
    case "waves":
      image = `repeating-radial-gradient(ellipse at 0 100%, transparent 0 7px, ${ink} 8px 9px, transparent 10px 17px)`;
      break;
    case "confetti":
      image = `linear-gradient(112deg, transparent 0 43%, ${ink} 44% 50%, transparent 51%), linear-gradient(28deg, transparent 0 42%, ${ink} 43% 49%, transparent 50%)`;
      break;
    case "stars":
      image = `radial-gradient(circle at 25% 25%, ${ink} 0 2px, transparent 2.5px), radial-gradient(circle at 75% 75%, ${ink} 0 1.5px, transparent 2px)`;
      break;
    case "leaves":
      image = `radial-gradient(ellipse at 25% 75%, ${ink} 0 3px, transparent 3.5px), radial-gradient(ellipse at 75% 25%, ${ink} 0 3px, transparent 3.5px)`;
      break;
    case "grid":
      image = `linear-gradient(${ink} 1px, transparent 1px), linear-gradient(90deg, ${ink} 1px, transparent 1px)`;
      break;
    case "diamonds":
      image = `repeating-conic-gradient(from 45deg, ${ink} 0 25%, transparent 0 50%)`;
      break;
    case "spring":
      image = `radial-gradient(circle at 20% 30%, ${ink} 0 2px, transparent 2.5px), radial-gradient(circle at 70% 70%, ${ink} 0 2px, transparent 2.5px)`;
      break;
    case "summer":
      image = `repeating-conic-gradient(from 0deg at 75% 25%, ${ink} 0 8deg, transparent 8deg 24deg)`;
      break;
    case "autumn":
      image = `linear-gradient(35deg, transparent 0 40%, ${ink} 41% 48%, transparent 49%), linear-gradient(145deg, transparent 0 48%, ${ink} 49% 56%, transparent 57%)`;
      break;
    case "winter":
    case "snow":
      image = `radial-gradient(circle, ${ink} 0 1.8px, transparent 2px), radial-gradient(circle, ${ink} 0 1px, transparent 1.5px)`;
      break;
    case "sunny":
      image = `repeating-conic-gradient(from 0deg at 85% 20%, ${ink} 0 7deg, transparent 7deg 24deg)`;
      break;
    case "cloudy":
      image = `radial-gradient(ellipse at 22% 35%, ${ink} 0 8px, transparent 9px), radial-gradient(ellipse at 72% 65%, ${ink} 0 10px, transparent 11px)`;
      break;
    case "rain":
      image = `repeating-linear-gradient(112deg, transparent 0 10px, ${ink} 11px 13px, transparent 14px 22px)`;
      break;
    default:
      break;
  }
  if (image) {
    base.backgroundImage = image;
    base.backgroundSize = size;
    base.backgroundPosition = "center";
  }
  return base;
}
