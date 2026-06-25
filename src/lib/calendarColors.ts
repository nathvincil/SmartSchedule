export const IOS_CALENDAR_COLOR_PALETTE = [
  { key: "red", label: "Red", color: "#ff3b30" },
  { key: "orange", label: "Orange", color: "#ff9500" },
  { key: "yellow", label: "Yellow", color: "#ffcc00" },
  { key: "green", label: "Green", color: "#34c759" },
  { key: "mint", label: "Mint", color: "#00c7be" },
  { key: "blue", label: "Blue", color: "#007aff" },
  { key: "indigo", label: "Indigo", color: "#5856d6" },
  { key: "purple", label: "Purple", color: "#af52de" },
  { key: "pink", label: "Pink", color: "#ff2d55" },
  { key: "gray", label: "Gray", color: "#8e8e93" },
] as const;

export type IosCalendarColor = typeof IOS_CALENDAR_COLOR_PALETTE[number];

export function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  const match = raw.match(/^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!match) return undefined;
  const hex = match[1].length === 8 ? match[1].slice(2) : match[1];
  return `#${hex.toLowerCase()}`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const color = normalizeHexColor(hex);
  if (!color) return null;
  return {
    r: Number.parseInt(color.slice(1, 3), 16),
    g: Number.parseInt(color.slice(3, 5), 16),
    b: Number.parseInt(color.slice(5, 7), 16),
  };
}

function colorDistance(a: string, b: string): number {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return Number.POSITIVE_INFINITY;
  // Weighted RGB distance, close enough for snapping arbitrary legacy Fasti colors to iOS chips.
  return (ca.r - cb.r) ** 2 * 0.3 + (ca.g - cb.g) ** 2 * 0.59 + (ca.b - cb.b) ** 2 * 0.11;
}

export function nearestIosCalendarColor(value: unknown): IosCalendarColor | null {
  const color = normalizeHexColor(value);
  if (!color) return null;
  return IOS_CALENDAR_COLOR_PALETTE.reduce<IosCalendarColor>((best, next) =>
    colorDistance(color, next.color) < colorDistance(color, best.color) ? next : best,
  IOS_CALENDAR_COLOR_PALETTE[0]);
}
