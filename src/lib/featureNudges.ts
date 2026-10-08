import { peopleHubApi } from "./peopleHub";

/** Matches server.ts's DISCOVERABLE_FEATURES — the app areas worth nudging toward.
 *  Kept in lockstep manually since the client has no reason to import server code. */
export const DISCOVERABLE_FEATURES = ["assistant", "import", "courses", "money", "people", "webapp"] as const;
export type DiscoverableFeature = (typeof DISCOVERABLE_FEATURES)[number];
export type FeatureNudgeTargetTab = Exclude<DiscoverableFeature, "webapp"> | "settings";
export type FeatureNudgeAvailability = Partial<Record<DiscoverableFeature, boolean>>;
export type FeatureNudgeSuggestions = {
  unused: DiscoverableFeature[];
  underused: DiscoverableFeature[];
};

export type FeatureNudgeCopy = { titleKey: string; bodyKey: string; tab: FeatureNudgeTargetTab };

export const FEATURE_NUDGE_META: Record<DiscoverableFeature, FeatureNudgeCopy> = {
  assistant: { titleKey: "nudge.title.assistant", bodyKey: "nudge.body.assistant", tab: "assistant" },
  import: { titleKey: "nudge.title.import", bodyKey: "nudge.body.import", tab: "import" },
  courses: { titleKey: "nudge.title.courses", bodyKey: "nudge.body.courses", tab: "courses" },
  money: { titleKey: "nudge.title.money", bodyKey: "nudge.body.money", tab: "money" },
  people: { titleKey: "nudge.title.people", bodyKey: "nudge.body.people", tab: "people" },
  webapp: { titleKey: "nudge.title.webapp", bodyKey: "nudge.body.webapp", tab: "settings" },
};

const CHECK_KEY = "fasti.featureNudgeChecked.v1";
const MIN_CHECK_GAP_MS = 14 * 24 * 60 * 60 * 1000;

export function isDiscoverableFeature(value: unknown): value is DiscoverableFeature {
  return typeof value === "string" && (DISCOVERABLE_FEATURES as readonly string[]).includes(value);
}

export function sanitizeUnusedFeatures(value: unknown): DiscoverableFeature[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isDiscoverableFeature))];
}

/** Once every two weeks at most — this is a discovery nudge, not something to nag with. */
export function shouldCheckFeatureNudges(): boolean {
  try {
    const last = Number(localStorage.getItem(CHECK_KEY) || "0");
    const elapsed = Date.now() - last;
    return !Number.isFinite(last) || last <= 0 || elapsed < 0 || elapsed >= MIN_CHECK_GAP_MS;
  } catch {
    return true;
  }
}

export function markFeatureNudgesChecked(): void {
  try { localStorage.setItem(CHECK_KEY, String(Date.now())); } catch { /* storage unavailable */ }
}

export async function fetchFeatureSuggestions(): Promise<FeatureNudgeSuggestions> {
  const res = await peopleHubApi<{ ok: true; unused?: unknown; underused?: unknown }>("/api/me/feature-nudges");
  return {
    unused: sanitizeUnusedFeatures(res.unused),
    underused: sanitizeUnusedFeatures(res.underused),
  };
}

/** Backwards-compatible helper for callers that only need never-opened areas. */
export async function fetchUnusedFeatures(): Promise<DiscoverableFeature[]> {
  return (await fetchFeatureSuggestions()).unused;
}

/** First unused feature the user hasn't already dismissed a nudge for. One at a time —
 *  showing several at once reads as nagging rather than a helpful tip. */
export function pickNudgeCandidate(
  unused: readonly unknown[],
  dismissedKeys: Record<string, boolean>,
  availability: FeatureNudgeAvailability = {},
): DiscoverableFeature | null {
  return sanitizeUnusedFeatures(unused).find((key) => (
    availability[key] !== false && !dismissedKeys[featureNudgeDismissKey(key)]
  )) || null;
}

export function featureNudgeDismissKey(feature: DiscoverableFeature): string {
  return `feature-nudge:${feature}`;
}
