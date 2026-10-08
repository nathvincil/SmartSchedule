import dayjs from "dayjs";
import { ACCENT_META, ALL_ACCENTS, PURCHASEABLE_THEMES, THEME_PRODUCT_IDS, activeDynamicThemes, type Accent, type PurchasableTheme } from "./tiers";
import { holidayKey, type HolidayKey } from "./launchGreeting";
import type { WeatherDay } from "./weather";

export type WhatsNewDestination = {
  tab: "home" | "calendar" | "assistant" | "import" | "settings" | "courses" | "money" | "people";
  settingsSection?: string;
  settingsFocus?: "themes" | "widgets";
  settingsTheme?: Accent;
};

export type WhatsNewItem = {
  id: string;
  kind: "new" | "theme" | "deal";
  /** UTC timestamp for release items; daily theme picks are shown independently. */
  publishedAt: number;
  /** Optional server-side expiry for scheduled announcements. */
  expiresAt?: number;
  title: string;
  body: string;
  action: string;
  destination: WhatsNewDestination;
  accent: string;
  /** Optional compact product visual for the discovery row. */
  visualTheme?: Accent;
  /** Daily theme picks remain visible after the user has caught up on releases. */
  isDailyTheme?: boolean;
};

export type ThemeRecommendationReason = "holiday" | "event" | "weather" | "season" | "daily";

export type ThemeRecommendation = {
  theme: PurchasableTheme;
  reason: ThemeRecommendationReason;
  reasonText: string;
};

export function whatsNewPreviewEnabled(env: { DEV?: boolean; PROD?: boolean }): boolean {
  return env.DEV === true && env.PROD !== true;
}

export function shouldShowWhatsNewToday(options: {
  preview: boolean;
  shownThisSession: boolean;
  lastShownDate: string | null | undefined;
  today: string;
}): boolean {
  return options.preview
    ? !options.shownThisSession
    : options.lastShownDate !== options.today;
}

const SOUTHERN_HEMISPHERE_REGIONS = new Set(["AU", "NZ", "ZA", "AR", "CL", "UY", "PY", "BO", "PE", "BR"]);

const HOLIDAY_THEME_POOLS: Record<HolidayKey, PurchasableTheme[]> = {
  newYear: ["midnight", "ocean", "candy"],
  christmas: ["mint", "candy", "forest"],
  christmasEve: ["midnight", "mint", "rose"],
  halloween: ["amber", "midnight", "rose"],
  julyFourth: ["ocean", "sunset", "rose"],
  canadaDay: ["rose", "mint", "ocean"],
  thanksgiving: ["amber", "forest", "sunset"],
};

const SEASON_THEME_POOLS: Record<"winter" | "spring" | "summer" | "fall", PurchasableTheme[]> = {
  winter: ["midnight", "lagoon", "lavender"],
  spring: ["mint", "lavender", "rose"],
  summer: ["ocean", "sunset", "candy"],
  fall: ["amber", "forest", "rose"],
};

const WEATHER_THEME_POOLS: Record<string, PurchasableTheme[]> = {
  storm: ["midnight", "lagoon"],
  snow: ["lagoon", "lavender", "mint"],
  rain: ["ocean", "midnight", "lagoon"],
  fog: ["mono", "lavender", "midnight"],
  hot: ["sunset", "amber", "candy"],
  cold: ["midnight", "lavender", "ocean"],
  clear: ["ocean", "sunset", "mint"],
};

function stableIndex(value: string, length: number): number {
  if (length <= 1) return 0;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % length;
}

function southernHemisphere(region?: string, latitude?: number): boolean {
  if (typeof latitude === "number" && Number.isFinite(latitude)) return latitude < 0;
  return SOUTHERN_HEMISPHERE_REGIONS.has(String(region || "").trim().toUpperCase());
}

export function seasonForDate(date = new Date(), region?: string, latitude?: number): "winter" | "spring" | "summer" | "fall" {
  const month = date.getMonth();
  const shifted = southernHemisphere(region, latitude) ? (month + 6) % 12 : month;
  if (shifted === 11 || shifted <= 1) return "winter";
  if (shifted <= 4) return "spring";
  if (shifted <= 7) return "summer";
  return "fall";
}

function weatherThemeReason(weather?: Pick<WeatherDay, "icon" | "tempMaxC" | "tempMinC" | "precipProb"> | null): { pool: PurchasableTheme[]; text: string } | null {
  if (!weather) return null;
  const icon = String(weather.icon || "").toLowerCase();
  if (WEATHER_THEME_POOLS[icon]) {
    const labels: Record<string, string> = {
      storm: "A moody pick for the stormy forecast",
      snow: "A cool pick for the snowy forecast",
      rain: "A calm pick for the rainy forecast",
      fog: "A soft pick for the foggy forecast",
      clear: "A bright pick for the clear forecast",
    };
    return { pool: WEATHER_THEME_POOLS[icon], text: labels[icon] || "A weather-matched pick for today" };
  }
  const high = Number(weather.tempMaxC);
  const low = Number(weather.tempMinC);
  if (Number.isFinite(high) && high >= 28) return { pool: WEATHER_THEME_POOLS.hot, text: "A warm pick for today's forecast" };
  if (Number.isFinite(low) && low <= -5) return { pool: WEATHER_THEME_POOLS.cold, text: "A cozy pick for today's cold forecast" };
  if (Number(weather.precipProb) >= 45) return { pool: WEATHER_THEME_POOLS.rain, text: "A calm pick for the chance of rain" };
  return null;
}

function themePoolWithoutExcluded(pool: readonly PurchasableTheme[], excluded: readonly string[]): PurchasableTheme[] {
  const blocked = new Set(excluded.flatMap((value) => {
    const clean = String(value || "").trim().toLowerCase();
    return clean ? [clean, THEME_PRODUCT_IDS[clean as PurchasableTheme]?.toLowerCase()] : [];
  }));
  return pool.filter((theme) => !blocked.has(theme) && !blocked.has(THEME_PRODUCT_IDS[theme].toLowerCase()));
}

export function selectFeaturedTheme(options: {
  date?: Date;
  region?: string;
  weather?: Pick<WeatherDay, "icon" | "tempMaxC" | "tempMinC" | "precipProb" | "latitude"> | null;
  exclude?: readonly string[];
} = {}): ThemeRecommendation {
  const date = options.date || new Date();
  const holiday = holidayKey(dayjs(date), options.region);
  const season = seasonForDate(date, options.region, options.weather?.latitude);
  const weather = weatherThemeReason(options.weather);
  const dynamicThemes = activeDynamicThemes({ date, region: options.region });
  const dynamicHolidayThemes = dynamicThemes.filter((theme) => ACCENT_META[theme].kind === "holiday" || ACCENT_META[theme].kind === "event");
  const dynamicSeasonThemes = dynamicThemes.filter((theme) => ACCENT_META[theme].kind === "seasonal");
  const holidayPool = dynamicHolidayThemes.length ? dynamicHolidayThemes : holiday ? HOLIDAY_THEME_POOLS[holiday] : null;
  const basePool = holidayPool || weather?.pool || (dynamicSeasonThemes.length ? dynamicSeasonThemes : SEASON_THEME_POOLS[season]);
  const fallbackPool = [...basePool, ...SEASON_THEME_POOLS[season], ...PURCHASEABLE_THEMES];
  const available = themePoolWithoutExcluded([...new Set(fallbackPool)], options.exclude || []);
  const pool = available.length ? available : PURCHASEABLE_THEMES;
  const theme = pool[stableIndex(`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}:${options.region || ""}:${options.weather?.icon || ""}`, pool.length)];

  if (holiday || dynamicHolidayThemes.length) {
    const labels: Record<HolidayKey, string> = {
      newYear: "A celebratory pick for New Year's Day",
      christmas: "A festive pick for Christmas",
      christmasEve: "A festive pick for Christmas Eve",
      halloween: "A playful pick for Halloween",
      julyFourth: "A celebratory pick for July 4",
      canadaDay: "A celebratory pick for Canada Day",
      thanksgiving: "A warm pick for Thanksgiving",
    };
    return { theme, reason: dynamicHolidayThemes.length && !holiday ? "event" : "holiday", reasonText: holiday ? labels[holiday] : `A special pick for ${ACCENT_META[theme].label}` };
  }
  if (weather) return { theme, reason: "weather", reasonText: weather.text };
  if (dynamicSeasonThemes.length) return { theme, reason: "season", reasonText: `A seasonal ${season} pick for your calendar` };
  return { theme, reason: "season", reasonText: `A ${season} pick for your calendar` };
}

export function dailyThemeWhatsNewItem(options: {
  date?: Date;
  region?: string;
  weather?: Pick<WeatherDay, "icon" | "tempMaxC" | "tempMinC" | "precipProb" | "latitude"> | null;
  exclude?: readonly string[];
} = {}): WhatsNewItem {
  const date = options.date || new Date();
  const recommendation = selectFeaturedTheme(options);
  const meta = ACCENT_META[recommendation.theme];
  const accessText = meta.includedTier === "pro" ? "get it with Pro" : "get it with Plus";
  return {
    id: `daily-theme-${whatsNewDayKey(date)}-${recommendation.theme}`,
    kind: "theme",
    publishedAt: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
    title: `${meta.label} is today's pick`,
    body: `${recommendation.reasonText}. Preview it, unlock it once, or ${accessText}.`,
    action: "Preview theme",
    destination: { tab: "settings", settingsSection: "appearance", settingsFocus: "themes", settingsTheme: recommendation.theme },
    accent: meta.colors[0],
    visualTheme: recommendation.theme,
    isDailyTheme: true,
  };
}

/** Keep this list short and outcome-focused. It is intentionally data-driven so
 * promotions and launches can be changed without rewriting the card component. */
export const WHATS_NEW_ITEMS: WhatsNewItem[] = [
  {
    id: "theme-unlocks-2026-08",
    kind: "theme",
    publishedAt: Date.parse("2026-08-20T12:00:00.000Z"),
    title: "Make Fasti yours",
    body: "Unlock evergreen themes with Plus, or get every seasonal and event drop with Pro.",
    action: "Explore themes",
    destination: { tab: "settings", settingsSection: "appearance", settingsFocus: "themes", settingsTheme: "ocean" },
    accent: "#8b5cf6",
    visualTheme: "ocean",
  },
  {
    id: "shared-calendar-updates-2026-08",
    kind: "new",
    publishedAt: Date.parse("2026-08-20T12:00:00.000Z"),
    title: "Shared events stay in step",
    body: "Review shared updates, proposals, and permissions from People without losing track of who changed what.",
    action: "Open People",
    destination: { tab: "people" },
    accent: "#18e0c8",
  },
  {
    id: "semester-planning-deal-2026-08",
    kind: "deal",
    publishedAt: Date.parse("2026-08-21T12:00:00.000Z"),
    title: "Plan the semester for less",
    body: "Annual Plus and Pro are the best-value way to keep your calendar, courses, and planning tools together all term.",
    action: "See plans",
    destination: { tab: "settings", settingsSection: "subscription" },
    accent: "#ffb454",
  },
];

export function whatsNewItemsSince(items: readonly WhatsNewItem[], lastOpenedAt: number | null | undefined): WhatsNewItem[] {
  if (!Number.isFinite(lastOpenedAt)) return [...items];
  return items.filter((item) => item.publishedAt > Number(lastOpenedAt));
}

export function cofounderThemeWhatsNewItem(grantedAt: number): WhatsNewItem {
  return {
    id: `cofounder-theme-${grantedAt}`,
    kind: "theme",
    publishedAt: grantedAt,
    title: "You are a Founding Contributor",
    body: "Your feedback account now has the exclusive gold Founding Contributor theme. It is yours to keep.",
    action: "Use your theme",
    destination: { tab: "settings", settingsSection: "appearance", settingsFocus: "themes", settingsTheme: "cofounder" },
    accent: "#d9a52f",
    visualTheme: "cofounder",
  };
}

export function whatsNewDayKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
