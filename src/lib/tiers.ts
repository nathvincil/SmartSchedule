import { canonicalBillingProductId } from "./billingProducts";
import {
  ACCENT_META,
  ALL_ACCENTS,
  PURCHASEABLE_THEMES,
  THEME_CATALOG,
  THEME_FALLBACK_PRICES,
  THEME_PRODUCT_IDS,
  activeDynamicThemes,
  seasonForThemeDate,
  themeContrastRatio,
  themeCssVariables,
  themeIsActiveOnDate,
  type Accent,
  type ContributorTheme,
  type OwnedTheme,
  type PurchasableTheme,
  type ThemeKind,
  type ThemeMeta,
  type ThemeMotion,
  type ThemePattern,
  type ThemeBackdrop,
  type ThemeSeason,
} from "./themeCatalog";

export {
  ACCENT_META,
  ALL_ACCENTS,
  PURCHASEABLE_THEMES,
  THEME_CATALOG,
  THEME_FALLBACK_PRICES,
  THEME_PRODUCT_IDS,
  activeDynamicThemes,
  seasonForThemeDate,
  themeContrastRatio,
  themeCssVariables,
  themeIsActiveOnDate,
  type Accent,
  type ContributorTheme,
  type OwnedTheme,
  type PurchasableTheme,
  type ThemeKind,
  type ThemeMeta,
  type ThemeMotion,
  type ThemePattern,
  type ThemeBackdrop,
  type ThemeSeason,
} from "./themeCatalog";

export type Tier = "free" | "plus" | "pro";

export interface TierLimits {
  uploadsPerMonth: number; // -1 = not governed by the monthly bucket (Free uses starter credits)
  activeEvents: number; // -1 = unlimited
  aiAsksPerMonth: number; // -1 = unlimited
  performanceInsightsPerMonth: number; // -1 = unlimited
  payForecast: boolean; // money intelligence: pay schedule, paydays, debts, projections
  travelWarnings: boolean;
  liveTraffic: boolean; // real-time traffic / transit delays & live ETA (Pro)
  aiEdits: boolean; // Planner can create/edit calendar from chat & check-ins (Plus+)
  plannerAppEdits: boolean; // Planner can edit non-calendar app domains such as money, workspace, and settings (Pro)
  gamePlan: boolean; // Study planner / game plan (Pro)
  calendarSync: boolean; // two-way device-calendar sync (Plus+)
  cloudSync: boolean; // account backup & cross-device sync (Plus+)
  syllabusAi: boolean; // AI syllabus extraction in the Course Hub (Plus+)
  grades: boolean; // per-course grade tracking + grade-weighted planning (Plus+); GPA/what-if calculators stay free
  studyTools: boolean; // AI-generated study tools such as course flashcards (Plus+)
  examMode: boolean; // timed, assessment-focused study sessions (Pro)
}

export interface TierInfo {
  key: Tier;
  name: string;
  priceMonthly: string;
  priceYearly: string;
  tagline: string;
  limits: TierLimits;
  perks: string[]; // i18n keys
}

export const TIERS: Record<Tier, TierInfo> = {
  free: {
    key: "free",
    name: "Free",
    priceMonthly: "$0",
    priceYearly: "$0",
    tagline: "tier.free.tagline",
    limits: {
      // Free imports are governed by the server's two starter credits, not the
      // monthly bucket used by paid plans. The client reads the account allowance
      // endpoint for the exact remaining balance.
      uploadsPerMonth: -1,
      activeEvents: 60,
      aiAsksPerMonth: 5,
      performanceInsightsPerMonth: 0,
      payForecast: false,
      travelWarnings: false,
      liveTraffic: false,
      aiEdits: false,
      plannerAppEdits: false,
      gamePlan: false,
      calendarSync: false,
      cloudSync: false,
      syllabusAi: false,
      grades: false,
      studyTools: false,
      examMode: false,
    },
    perks: ["perk.calendar", "perk.manual", "perk.basicReminders", "perk.overlap", "perk.checkin", "perk.courseManual", "perk.gpaCalc", "perk.eventWeather", "perk.weatherAlerts"],
  },
  plus: {
    key: "plus",
    name: "Plus",
    priceMonthly: "CA$6.99",
    priceYearly: "CA$59.99",
    tagline: "tier.plus.tagline",
    limits: {
      uploadsPerMonth: 60,
      activeEvents: -1,
      aiAsksPerMonth: 100,
      performanceInsightsPerMonth: 5,
      payForecast: true,
      travelWarnings: true,
      liveTraffic: true,
      aiEdits: true,
      plannerAppEdits: false,
      gamePlan: false,
      calendarSync: true,
      cloudSync: true,
      syllabusAi: true,
      grades: true,
      studyTools: true,
      examMode: false,
    },
    perks: ["perk.unlimitedEvents", "perk.imports60", "perk.aiEdits", "perk.moneyIntel", "perk.syllabusAi", "perk.gradeTracking", "perk.studyTools", "perk.calendarSync", "perk.cloudSync", "perk.travelWarnings", "perk.ai100"],
  },
  pro: {
    key: "pro",
    name: "Pro",
    priceMonthly: "CA$13.99",
    priceYearly: "CA$119.99",
    tagline: "tier.pro.tagline",
    limits: {
      uploadsPerMonth: 200,
      activeEvents: -1,
      aiAsksPerMonth: 300,
      performanceInsightsPerMonth: 30,
      payForecast: true,
      travelWarnings: true,
      liveTraffic: true,
      aiEdits: true,
      plannerAppEdits: true,
      gamePlan: true,
      calendarSync: true,
      cloudSync: true,
      syllabusAi: true,
      grades: true,
      studyTools: true,
      examMode: true,
    },
    perks: ["perk.everythingPlus", "perk.gamePlan", "perk.performanceInsights30", "perk.ai300", "perk.imports200", "perk.studyTools", "perk.liveTraffic", "perk.allThemes", "perk.examMode"],
  },
};

/** Shared client-side policy for every entry point that can request syllabus-mode extraction. */
export function tierAllowsImportKind(tier: Tier, kind: "schedule" | "syllabus"): boolean {
  return kind === "schedule" || TIERS[tier].limits.syllabusAi;
}

type EventLimitRecord = { cancelled?: boolean; deviceDeletePending?: boolean };

/** Count only events that consume the plan's active-event allowance. */
export function activeEventCount(events: readonly EventLimitRecord[]): number {
  return events.reduce((count, event) => count + (event.cancelled || event.deviceDeletePending ? 0 : 1), 0);
}

/** Shared event-cap policy used by every calendar write path. */
export function tierCanAddEvents(tier: Tier, events: readonly EventLimitRecord[], additional = 1): boolean {
  const limit = TIERS[tier].limits.activeEvents;
  return limit < 0 || activeEventCount(events) + Math.max(0, Math.floor(additional)) <= limit;
}

// ── Price helpers (annual-first framing: show the lower per-month-equivalent) ──
/** Numeric value of a price string ("CA$59.99" → 59.99). */
export function priceNumber(s: string): number {
  return Number(s.replace(/[^0-9.]/g, "")) || 0;
}
/** Currency prefix of a price string ("CA$59.99" → "CA$"). */
export function priceCurrency(s: string): string {
  return s.replace(/[\d.,\s]/g, "") || "$";
}
/** A yearly price expressed as a per-month figure ("CA$59.99/yr" → "CA$5.00"). */
export function yearlyPerMonth(tier: Tier): string {
  const info = TIERS[tier];
  const y = priceNumber(info.priceYearly);
  if (!y) return info.priceMonthly;
  return `${priceCurrency(info.priceYearly)}${(y / 12).toFixed(2)}`;
}
/** Percent saved by paying yearly instead of monthly (0 if not computable). */
export function yearlySavingsPct(tier: Tier): number {
  const m = priceNumber(TIERS[tier].priceMonthly);
  const y = priceNumber(TIERS[tier].priceYearly);
  if (!m || !y) return 0;
  return Math.round((1 - y / (m * 12)) * 100);
}

export function themeForProductIdentifier(productIdentifier?: string | null): PurchasableTheme | null {
  const id = canonicalBillingProductId(productIdentifier).toLowerCase();
  if (!id) return null;
  return (Object.entries(THEME_PRODUCT_IDS).find(([, productId]) => productId.toLowerCase() === id)?.[0] as PurchasableTheme | undefined) || null;
}

const RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2 };
export function tierAtLeast(have: Tier, need: Tier): boolean {
  return RANK[have] >= RANK[need];
}

export type ThemeUpgradeTier = Exclude<Tier, "free">;

/** The subscription tier that includes a locked catalog theme for this user. */
export function themeUpgradeTier(accent: Accent, tier: Tier): ThemeUpgradeTier | null {
  if (accent === "default" || accent === "cofounder") return null;
  const includedTier = ACCENT_META[accent]?.includedTier;
  if (!includedTier || includedTier === "free" || tierAtLeast(tier, includedTier)) return null;
  return includedTier;
}

export function accentUnlocked(accent: Accent, tier: Tier, ownedThemes: readonly string[] = []): boolean {
  if (accent === "default") return true;
  const meta = ACCENT_META[accent];
  if (!meta) return false;
  // Founding Contributor is intentionally not a subscription perk. It is an
  // account reward for people whose feedback helped ship an improvement.
  if (accent === "cofounder") return ownedThemes.includes("cofounder");
  return tierAtLeast(tier, meta.includedTier) || ownedThemes.includes(accent) || ownedThemes.includes(THEME_PRODUCT_IDS[accent]);
}
