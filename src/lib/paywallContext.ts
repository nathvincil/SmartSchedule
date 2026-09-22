import type { Tier } from "./tiers";

/** A specific reason a paywall opened — lets the Paywall show copy that explains
 *  exactly what the user just tried to do, what it unlocks, and which tier gives it,
 *  instead of a generic pitch. Copy lives in i18n under `paywall.ctx.<key>.title` and
 *  `paywall.ctx.<key>.body`; `tier` is the plan that unlocks that feature. */
export type PaywallContext =
  | "groupCreate"
  | "plannerChat"
  | "icsFeed"
  | "shareAutoSync"
  | "shareLimit"
  | "moneyForecast"
  | "calendarSync"
  | "cloudSync"
  | "commute"
  | "import"
  | "uploadLimit"
  | "syllabusAi"
  | "grades"
  | "studyTools"
  | "accents"
  | "seasonalThemes"
  | "aiAsks"
  | "aiAsksPro"
  | "performanceInsights"
  | "appEdits"
  | "gamePlan"
  | "webAccess"
  | "examMode";

export const PAYWALL_CONTEXT_TIER: Record<PaywallContext, Tier> = {
  groupCreate: "plus",
  plannerChat: "pro",
  icsFeed: "pro",
  shareAutoSync: "plus",
  shareLimit: "plus",
  moneyForecast: "plus",
  calendarSync: "plus",
  cloudSync: "plus",
  commute: "plus",
  import: "plus",
  uploadLimit: "plus",
  syllabusAi: "plus",
  grades: "plus",
  studyTools: "plus",
  accents: "plus",
  seasonalThemes: "pro",
  aiAsks: "plus",
  aiAsksPro: "pro",
  performanceInsights: "pro",
  appEdits: "pro",
  gamePlan: "pro",
  webAccess: "pro",
  examMode: "pro",
};

export function isPaywallContext(value: unknown): value is PaywallContext {
  return typeof value === "string" && value in PAYWALL_CONTEXT_TIER;
}
