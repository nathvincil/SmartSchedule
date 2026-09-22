export type ThemeTier = "free" | "plus" | "pro";
export type ThemeKind = "evergreen" | "seasonal" | "holiday" | "event";
export type ThemeMotion = "drift" | "shimmer" | "sparkle" | "pulse" | "wave" | "orbit" | "snow" | "petals" | "lanterns" | "fireworks" | "none";
export type ThemePattern = "aurora" | "waves" | "stars" | "leaves" | "snow" | "confetti" | "lanterns" | "hearts" | "fireworks" | "petals" | "ribbons" | "grid";
export type ThemeBackdrop = "aurora" | "wave-grid" | "starfield" | "leaf-drift" | "snowfall" | "petal-garden" | "lantern-sky" | "heart-glow" | "firework-sky" | "halloween-night" | "flag-wind" | "confetti-field" | "none";
export type ThemeSeason = "winter" | "spring" | "summer" | "fall";

export type ThemeDateRule =
  | { type: "date"; month: number; day: number; regions?: readonly string[] }
  | { type: "range"; start: readonly [number, number]; end: readonly [number, number]; regions?: readonly string[] }
  | { type: "nthWeekday"; month: number; weekday: number; nth: number; regions?: readonly string[] }
  | { type: "easterWindow"; startOffset: number; endOffset: number; regions?: readonly string[] }
  | { type: "season"; season: ThemeSeason; regions?: readonly string[] };

export interface ThemeMeta {
  label: string;
  includedTier: ThemeTier;
  kind: ThemeKind;
  colors: readonly [string, string];
  motion: ThemeMotion;
  pattern: ThemePattern;
  backdrop: ThemeBackdrop;
  flagRegion?: string;
  iconGlyph?: string;
  priceTier: "standard" | "premium";
  rules?: readonly ThemeDateRule[];
}

function backdropFor(motion: ThemeMotion, pattern: ThemePattern): ThemeBackdrop {
  if (pattern === "aurora") return "aurora";
  if (pattern === "waves") return "wave-grid";
  if (pattern === "stars") return "starfield";
  if (pattern === "leaves") return "leaf-drift";
  if (pattern === "snow") return "snowfall";
  if (pattern === "petals") return "petal-garden";
  if (pattern === "lanterns") return "lantern-sky";
  if (pattern === "hearts") return "heart-glow";
  if (pattern === "fireworks") return "firework-sky";
  if (pattern === "confetti") return "confetti-field";
  if (motion === "fireworks") return "firework-sky";
  return "wave-grid";
}

const evergreen = (label: string, colors: readonly [string, string], motion: ThemeMotion, pattern: ThemePattern): ThemeMeta => ({
  label,
  includedTier: "plus",
  kind: "evergreen",
  colors,
  motion,
  pattern,
  backdrop: backdropFor(motion, pattern),
  priceTier: "standard",
});

const premium = (
  label: string,
  colors: readonly [string, string],
  motion: ThemeMotion,
  pattern: ThemePattern,
  rules: readonly ThemeDateRule[],
  kind: Exclude<ThemeKind, "evergreen"> = "seasonal",
  visual: Pick<ThemeMeta, "backdrop" | "flagRegion" | "iconGlyph"> = { backdrop: backdropFor(motion, pattern) },
): ThemeMeta => ({
  label,
  includedTier: "pro",
  kind,
  colors,
  motion,
  pattern,
  ...visual,
  priceTier: "premium",
  rules,
});

const date = (month: number, day: number, regions?: readonly string[]): ThemeDateRule => ({ type: "date", month, day, regions });
const range = (start: readonly [number, number], end: readonly [number, number], regions?: readonly string[]): ThemeDateRule => ({ type: "range", start, end, regions });
const nth = (month: number, weekday: number, nthWeek: number, regions?: readonly string[]): ThemeDateRule => ({ type: "nthWeekday", month, weekday, nth: nthWeek, regions });
const easter = (startOffset: number, endOffset: number, regions?: readonly string[]): ThemeDateRule => ({ type: "easterWindow", startOffset, endOffset, regions });
const season = (value: ThemeSeason, regions?: readonly string[]): ThemeDateRule => ({ type: "season", season: value, regions });

/**
 * The complete visual catalog. Evergreen themes are included with Plus and Pro.
 * Seasonal, holiday, and event themes are included with Pro and remain available
 * as permanent individual purchases. Date rules are intentionally data-driven so
 * the daily pick can change without another UI implementation.
 */
export const THEME_CATALOG = {
  default: { label: "Aurora", includedTier: "free", kind: "evergreen", colors: ["#7c5cff", "#18e0c8"], motion: "drift", pattern: "aurora", backdrop: "aurora", priceTier: "standard" },
  sunset: evergreen("Sunset", ["#ff7a45", "#ff4d8d"], "shimmer", "waves"),
  ocean: evergreen("Ocean", ["#3b82f6", "#22d3ee"], "wave", "waves"),
  forest: evergreen("Forest", ["#22c55e", "#a3e635"], "drift", "leaves"),
  rose: evergreen("Rose", ["#f43f5e", "#a855f7"], "pulse", "hearts"),
  mono: evergreen("Graphite", ["#9aa0b4", "#d6d6df"], "shimmer", "grid"),
  lavender: evergreen("Lavender", ["#8b5cf6", "#ec4899"], "drift", "petals"),
  mint: evergreen("Mint", ["#10b981", "#67e8f9"], "wave", "waves"),
  amber: evergreen("Amber", ["#f59e0b", "#ef4444"], "pulse", "ribbons"),
  midnight: evergreen("Midnight", ["#6366f1", "#06b6d4"], "orbit", "stars"),
  candy: evergreen("Candy", ["#fb7185", "#f0abfc"], "sparkle", "confetti"),
  lagoon: evergreen("Lagoon", ["#14b8a6", "#3b82f6"], "wave", "waves"),

  northernLights: premium("Northern Lights", ["#22d3ee", "#a78bfa"], "drift", "aurora", [season("winter")]),
  frostline: premium("Frostline", ["#bae6fd", "#818cf8"], "shimmer", "snow", [season("winter")]),
  snowglobe: premium("Snowglobe", ["#e0f2fe", "#c4b5fd"], "snow", "snow", [range([12, 1], [2, 15])]),
  winterSolstice: premium("Winter Solstice", ["#312e81", "#fbbf24"], "orbit", "stars", [date(12, 21)]),
  cherryBlossom: premium("Cherry Blossom", ["#f9a8d4", "#fbcfe8"], "petals", "petals", [season("spring")]),
  springMeadow: premium("Spring Meadow", ["#4ade80", "#facc15"], "drift", "leaves", [season("spring")]),
  rainyDay: premium("Rainy Day", ["#64748b", "#38bdf8"], "wave", "waves", [range([3, 1], [5, 31])]),
  gardenParty: premium("Garden Party", ["#34d399", "#f472b6"], "sparkle", "petals", [range([5, 15], [6, 30])]),
  midsummer: premium("Midsummer", ["#fbbf24", "#fb7185"], "shimmer", "ribbons", [date(6, 21)]),
  beachDay: premium("Beach Day", ["#38bdf8", "#fcd34d"], "wave", "waves", [season("summer")]),
  firefly: premium("Firefly", ["#0f766e", "#fde047"], "sparkle", "stars", [range([6, 15], [8, 31])]),
  harvestMoon: premium("Harvest Moon", ["#f59e0b", "#7c2d12"], "orbit", "stars", [range([9, 15], [11, 15])]),
  cozySweater: premium("Cozy Sweater", ["#b45309", "#be123c"], "pulse", "ribbons", [season("fall")]),
  pumpkinSpice: premium("Pumpkin Spice", ["#f97316", "#78350f"], "shimmer", "leaves", [range([9, 15], [11, 15])]),
  bonfire: premium("Bonfire", ["#ef4444", "#f59e0b"], "pulse", "fireworks", [range([10, 15], [12, 1])]),
  backToSchool: premium("Back to School", ["#2563eb", "#facc15"], "shimmer", "grid", [range([8, 15], [9, 15])], "event"),
  examSeason: premium("Exam Season", ["#7c3aed", "#06b6d4"], "orbit", "grid", [range([4, 1], [6, 30]), range([11, 15], [12, 20])], "event"),

  newYearsEve: premium("New Year's Eve", ["#111827", "#fbbf24"], "fireworks", "fireworks", [date(12, 31)], "holiday"),
  valentines: premium("Valentine's", ["#e11d48", "#f9a8d4"], "pulse", "hearts", [date(2, 14)], "holiday"),
  lunarNewYear: premium("Lunar New Year", ["#dc2626", "#facc15"], "fireworks", "ribbons", [range([1, 20], [2, 25])], "holiday"),
  stPatricks: premium("St. Patrick's", ["#16a34a", "#84cc16"], "drift", "leaves", [date(3, 17)], "holiday"),
  easterBloom: premium("Easter Bloom", ["#c084fc", "#f9a8d4"], "petals", "petals", [easter(-10, 1)], "holiday"),
  ramadanLantern: premium("Ramadan Lantern", ["#1e3a8a", "#fbbf24"], "lanterns", "lanterns", [range([2, 15], [4, 15])], "holiday"),
  eidMoon: premium("Eid Moon", ["#0f766e", "#fcd34d"], "orbit", "stars", [range([3, 15], [5, 15])], "holiday"),
  earthDay: premium("Earth Day", ["#15803d", "#38bdf8"], "drift", "leaves", [date(4, 22)], "holiday"),
  prideSpectrum: premium("Pride Spectrum", ["#ef4444", "#8b5cf6"], "shimmer", "ribbons", [range([6, 1], [6, 30])], "event"),
  canadaDay: premium("Canada Day", ["#dc2626", "#f8fafc"], "fireworks", "ribbons", [date(7, 1, ["CA", "CAN"])], "holiday", { backdrop: "flag-wind", flagRegion: "CA", iconGlyph: "🍁" }),
  julyFourth: premium("Independence Day", ["#2563eb", "#ef4444"], "fireworks", "fireworks", [date(7, 4, ["US", "USA"])], "holiday", { backdrop: "flag-wind", flagRegion: "US", iconGlyph: "★" }),
  bastille: premium("Bastille Day", ["#2563eb", "#ef4444"], "fireworks", "ribbons", [date(7, 14, ["FR", "FRA"])], "holiday", { backdrop: "flag-wind", flagRegion: "FR", iconGlyph: "⚜" }),
  diwali: premium("Diwali Glow", ["#f97316", "#facc15"], "lanterns", "lanterns", [range([10, 15], [11, 20])], "holiday"),
  halloween: premium("Halloween", ["#f97316", "#7c3aed"], "sparkle", "fireworks", [date(10, 31)], "holiday", { backdrop: "halloween-night" }),
  diaDeMuertos: premium("Dia de Muertos", ["#f43f5e", "#facc15"], "sparkle", "petals", [range([10, 31], [11, 2])], "holiday"),
  thanksgiving: premium("Thanksgiving", ["#b45309", "#ea580c"], "drift", "leaves", [nth(11, 4, 4, ["US", "USA"]), nth(10, 4, 2, ["CA", "CAN"])], "holiday"),
  christmas: premium("Christmas", ["#dc2626", "#16a34a"], "sparkle", "snow", [date(12, 25)], "holiday"),
  hanukkah: premium("Hanukkah", ["#2563eb", "#f8fafc"], "lanterns", "stars", [range([12, 1], [1, 10])], "holiday"),
  kwanzaa: premium("Kwanzaa", ["#dc2626", "#16a34a"], "pulse", "ribbons", [range([12, 26], [1, 2])], "holiday"),
  boxingDay: premium("Boxing Day", ["#0f766e", "#f8fafc"], "shimmer", "confetti", [date(12, 26, ["CA", "CAN", "GB", "GBR", "AU", "AUS", "NZ", "NZL"])], "holiday"),

  // Country spotlights are separate paid themes so the flag, palette, and
  // launcher mark can feel intentional for each launch market.
  australiaDay: premium("Australia Day", ["#0f3d91", "#facc15"], "wave", "stars", [date(1, 26, ["AU", "AUS"])], "holiday", { backdrop: "flag-wind", flagRegion: "AU", iconGlyph: "✦" }),
  waitangiDay: premium("Waitangi Day", ["#0f3d91", "#ef4444"], "wave", "ribbons", [date(2, 6, ["NZ", "NZL"])], "holiday", { backdrop: "flag-wind", flagRegion: "NZ", iconGlyph: "✦" }),
  republicIndia: premium("Republic Day", ["#f97316", "#16a34a"], "fireworks", "ribbons", [date(1, 26, ["IN", "IND"])], "holiday", { backdrop: "flag-wind", flagRegion: "IN", iconGlyph: "☼" }),
  unionBritain: premium("Union Celebration", ["#1d4ed8", "#ef4444"], "fireworks", "stars", [date(6, 2, ["GB", "GBR"])], "holiday", { backdrop: "flag-wind", flagRegion: "GB", iconGlyph: "✦" }),
  republicItaly: premium("Republic Day", ["#16a34a", "#ef4444"], "wave", "ribbons", [date(6, 2, ["IT", "ITA"])], "holiday", { backdrop: "flag-wind", flagRegion: "IT", iconGlyph: "✦" }),
  portugalDay: premium("Portugal Day", ["#16a34a", "#ef4444"], "shimmer", "ribbons", [date(6, 10, ["PT", "PRT"])], "holiday", { backdrop: "flag-wind", flagRegion: "PT", iconGlyph: "✦" }),
  brazilIndependence: premium("Brazil Independence", ["#16a34a", "#facc15"], "drift", "stars", [date(9, 7, ["BR", "BRA"])], "holiday", { backdrop: "flag-wind", flagRegion: "BR", iconGlyph: "◆" }),
  mexicoIndependence: premium("Mexico Independence", ["#16a34a", "#ef4444"], "fireworks", "ribbons", [date(9, 16, ["MX", "MEX"])], "holiday", { backdrop: "flag-wind", flagRegion: "MX", iconGlyph: "✦" }),
  germanUnity: premium("German Unity", ["#111827", "#facc15"], "shimmer", "ribbons", [date(10, 3, ["DE", "DEU"])], "holiday", { backdrop: "flag-wind", flagRegion: "DE", iconGlyph: "✦" }),
  spainNational: premium("Spain National Day", ["#ef4444", "#facc15"], "pulse", "ribbons", [date(10, 12, ["ES", "ESP"])], "holiday", { backdrop: "flag-wind", flagRegion: "ES", iconGlyph: "✦" }),
  japanCulture: premium("Japan Culture Day", ["#ef4444", "#f8fafc"], "petals", "petals", [date(11, 3, ["JP", "JPN"])], "holiday", { backdrop: "flag-wind", flagRegion: "JP", iconGlyph: "●" }),
  koreaLiberation: premium("Korea Liberation", ["#2563eb", "#ef4444"], "wave", "ribbons", [date(8, 15, ["KR", "KOR"])], "holiday", { backdrop: "flag-wind", flagRegion: "KR", iconGlyph: "☯" }),

  cofounder: { label: "Founding Contributor", includedTier: "pro", kind: "event", colors: ["#e8ba54", "#8d5a14"], motion: "shimmer", pattern: "ribbons", backdrop: "wave-grid", iconGlyph: "✦", priceTier: "standard" },
} as const satisfies Record<string, ThemeMeta>;

export type Accent = keyof typeof THEME_CATALOG;
export type ContributorTheme = "cofounder";
export type PurchasableTheme = Exclude<Accent, "default" | ContributorTheme>;
export type OwnedTheme = PurchasableTheme | ContributorTheme;

export const ALL_ACCENTS = Object.keys(THEME_CATALOG) as Accent[];
export const ACCENT_META = THEME_CATALOG as Record<Accent, ThemeMeta>;
export const PURCHASEABLE_THEMES = ALL_ACCENTS.filter((accent): accent is PurchasableTheme => accent !== "default" && accent !== "cofounder");

/**
 * Store product IDs must be valid on both App Store Connect and Google Play.
 * Play only permits lowercase letters, digits, underscores, and periods, so
 * catalog keys such as `northernLights` become `northern_lights` here.
 *
 * These products have not been published yet; keep the resulting IDs stable
 * once the live catalog is provisioned.
 */
function themeProductSlug(theme: PurchasableTheme): string {
  return theme.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

export const THEME_PRODUCT_IDS = Object.fromEntries(
  PURCHASEABLE_THEMES.map((theme) => [theme, `fasti_theme_${themeProductSlug(theme)}`])
) as Record<PurchasableTheme, string>;

export const THEME_FALLBACK_PRICES = Object.fromEntries(
  PURCHASEABLE_THEMES.map((theme) => [theme, ACCENT_META[theme].priceTier === "premium" ? "CA$5.99" : "CA$3.99"])
) as Record<PurchasableTheme, string>;

const SOUTHERN_HEMISPHERE_REGIONS = new Set(["AU", "AUS", "NZ", "NZL", "ZA", "ZAF", "AR", "ARG", "CL", "CHL", "UY", "URY", "PY", "PRY", "BO", "BOL", "PE", "PER", "BR", "BRA"]);

function normalizedRegion(region?: string): string {
  return String(region || "").trim().toUpperCase();
}

function regionMatches(ruleRegions: readonly string[] | undefined, region?: string): boolean {
  if (!ruleRegions?.length) return true;
  const value = normalizedRegion(region);
  return !!value && ruleRegions.includes(value);
}

export function seasonForThemeDate(date = new Date(), region?: string): ThemeSeason {
  const month = date.getMonth();
  const shifted = SOUTHERN_HEMISPHERE_REGIONS.has(normalizedRegion(region)) ? (month + 6) % 12 : month;
  if (shifted === 11 || shifted <= 1) return "winter";
  if (shifted <= 4) return "spring";
  if (shifted <= 7) return "summer";
  return "fall";
}

function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 1);
  return Math.floor((date.getTime() - start.getTime()) / 86400000);
}

function dayNumber(month: number, day: number, year: number): number {
  return dayOfYear(new Date(year, month - 1, day));
}

function easterDate(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function ruleMatches(rule: ThemeDateRule, date: Date, region?: string): boolean {
  if (!regionMatches(rule.regions, region)) return false;
  if (rule.type === "season") return seasonForThemeDate(date, region) === rule.season;
  if (rule.type === "date") return date.getMonth() + 1 === rule.month && date.getDate() === rule.day;
  if (rule.type === "nthWeekday") {
    if (date.getMonth() + 1 !== rule.month || date.getDay() !== rule.weekday) return false;
    return Math.floor((date.getDate() - 1) / 7) + 1 === rule.nth;
  }
  if (rule.type === "easterWindow") {
    const easterDay = dayOfYear(easterDate(date.getFullYear()));
    return dayOfYear(date) >= easterDay + rule.startOffset && dayOfYear(date) <= easterDay + rule.endOffset;
  }
  const value = dayNumber(date.getMonth() + 1, date.getDate(), date.getFullYear());
  const start = dayNumber(rule.start[0], rule.start[1], date.getFullYear());
  const end = dayNumber(rule.end[0], rule.end[1], date.getFullYear());
  return start <= end ? value >= start && value <= end : value >= start || value <= end;
}

export function themeIsActiveOnDate(theme: Accent, date = new Date(), region?: string): boolean {
  const rules = ACCENT_META[theme]?.rules;
  return !!rules?.some((rule) => ruleMatches(rule, date, region));
}

export function activeDynamicThemes(options: { date?: Date; region?: string } = {}): PurchasableTheme[] {
  const date = options.date || new Date();
  return PURCHASEABLE_THEMES.filter((theme) => themeIsActiveOnDate(theme, date, options.region));
}

type Rgb = readonly [number, number, number];

function parseHexColor(value: string): Rgb {
  const hex = value.replace(/^#/, "");
  if (!/^[\da-f]{6}$/i.test(hex)) throw new Error(`Unsupported theme color: ${value}`);
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16)];
}

function rgbToHex([red, green, blue]: Rgb): string {
  return `#${[red, green, blue].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

function mixHexColor(from: string, to: string, amount: number): string {
  const start = parseHexColor(from);
  const end = parseHexColor(to);
  const clamped = Math.max(0, Math.min(1, amount));
  return rgbToHex(start.map((channel, index) => channel + (end[index] - channel) * clamped) as unknown as Rgb);
}

function relativeLuminance(value: string): number {
  const channels = parseHexColor(value).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

export function themeContrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(first), relativeLuminance(second));
  const darker = Math.min(relativeLuminance(first), relativeLuminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureContrast(color: string, backgrounds: readonly string[], toward: string, minimum = 4.5): string {
  const passes = (candidate: string) => backgrounds.every((background) => themeContrastRatio(candidate, background) >= minimum);
  if (passes(color)) return color.toLowerCase();
  if (!passes(toward)) throw new Error(`Cannot make ${color} readable against ${backgrounds.join(", ")}`);

  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 24; iteration += 1) {
    const middle = (low + high) / 2;
    if (passes(mixHexColor(color, toward, middle))) high = middle;
    else low = middle;
  }
  return mixHexColor(color, toward, high);
}

export function themeCssVariables(theme: Accent): Record<string, string> {
  const meta = ACCENT_META[theme] || ACCENT_META.default;
  const [primary, secondary] = meta.colors;
  return {
    "--accent": primary,
    "--accent-2": secondary,
    // Controls keep white labels across every catalog palette. Decorative art
    // continues to use the unmodified theme colors above.
    "--accent-control": ensureContrast(primary, ["#ffffff"], "#07070b"),
    "--accent-2-control": ensureContrast(secondary, ["#ffffff"], "#07070b"),
    // Accent-colored text and icons need different values in light and dark UI.
    "--accent-readable-light": ensureContrast(primary, ["#eef0f6", "#ffffff"], "#07070b"),
    "--accent-readable-dark": ensureContrast(primary, ["#0a0a0f", "#121219"], "#ffffff"),
  };
}
