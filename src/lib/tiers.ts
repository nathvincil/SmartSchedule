export type Tier = "free" | "plus" | "pro";

export interface TierLimits {
  uploadsPerMonth: number; // -1 = unlimited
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
      uploadsPerMonth: 10,
      activeEvents: 30,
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
    },
    perks: ["perk.everythingPlus", "perk.gamePlan", "perk.performanceInsights30", "perk.ai300", "perk.imports200", "perk.studyTools", "perk.liveTraffic", "perk.allThemes", "perk.examMode"],
  },
};

/** Shared client-side policy for every entry point that can request syllabus-mode extraction. */
export function tierAllowsImportKind(tier: Tier, kind: "schedule" | "syllabus"): boolean {
  return kind === "schedule" || TIERS[tier].limits.syllabusAi;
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

export const ALL_ACCENTS = ["default", "sunset", "ocean", "forest", "rose", "mono", "lavender", "mint", "amber", "midnight", "candy", "lagoon"] as const;
export type Accent = (typeof ALL_ACCENTS)[number];

export const ACCENT_META: Record<Accent, { label: string; minTier: Tier; colors: [string, string] }> = {
  default: { label: "Aurora", minTier: "free", colors: ["#7c5cff", "#18e0c8"] },
  ocean: { label: "Ocean", minTier: "plus", colors: ["#3b82f6", "#22d3ee"] },
  sunset: { label: "Sunset", minTier: "plus", colors: ["#ff7a45", "#ff4d8d"] },
  forest: { label: "Forest", minTier: "pro", colors: ["#22c55e", "#a3e635"] },
  rose: { label: "Rose", minTier: "pro", colors: ["#f43f5e", "#a855f7"] },
  mono: { label: "Graphite", minTier: "pro", colors: ["#9aa0b4", "#d6d6df"] },
  lavender: { label: "Lavender", minTier: "plus", colors: ["#8b5cf6", "#ec4899"] },
  mint: { label: "Mint", minTier: "plus", colors: ["#10b981", "#67e8f9"] },
  amber: { label: "Amber", minTier: "pro", colors: ["#f59e0b", "#ef4444"] },
  midnight: { label: "Midnight", minTier: "pro", colors: ["#6366f1", "#06b6d4"] },
  candy: { label: "Candy", minTier: "pro", colors: ["#fb7185", "#f0abfc"] },
  lagoon: { label: "Lagoon", minTier: "pro", colors: ["#14b8a6", "#3b82f6"] },
};

const RANK: Record<Tier, number> = { free: 0, plus: 1, pro: 2 };
export function tierAtLeast(have: Tier, need: Tier): boolean {
  return RANK[have] >= RANK[need];
}

export function accentUnlocked(accent: Accent, tier: Tier): boolean {
  return tierAtLeast(tier, ACCENT_META[accent].minTier);
}
