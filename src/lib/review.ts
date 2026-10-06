// Store-review prompting deliberately follows the stricter common denominator:
// ask only after repeat value, never on launch, and leave months between attempts.

import { trackAnalyticsEvent } from "./analytics";

const KEY = "fasti-review-v3";
const DAY_MS = 24 * 60 * 60 * 1000;
export const REVIEW_PROMPT_MIN_INSTALL_AGE_MS = 3 * DAY_MS;
export const REVIEW_PROMPT_MIN_SESSIONS = 3;
const PROMPT_GAP_MS = 120 * DAY_MS;
const HISTORY_WINDOW_MS = 365 * DAY_MS;
const MAX_PROMPTS_PER_YEAR = 3;

export type AutomaticGrowthPrompt = "review" | "referral";
let automaticGrowthPromptThisSession: AutomaticGrowthPrompt | null = null;

export type ReviewState = {
  installAt?: number;
  sessions?: number;
  positiveOutcomes?: number;
  promptHistory?: number[];
};

function read(): ReviewState {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}"); }
  catch { return {}; }
}

function write(state: ReviewState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { /* storage unavailable */ }
}

function trackReview(name: string, target: string, meta: Record<string, string | number | boolean | null | undefined> = {}) {
  trackAnalyticsEvent({
    name,
    category: "growth",
    feature: "review_prompt",
    screen: "review_prompt",
    target,
    meta,
  });
}

function ensureInstall(state: ReviewState): ReviewState {
  if (!state.installAt) state.installAt = Date.now();
  state.promptHistory = (state.promptHistory || []).filter((at) => Date.now() - at < HISTORY_WINDOW_MS);
  write(state);
  return state;
}

async function requestNativeReview(target: string, meta: Record<string, string | number | boolean | null | undefined> = {}): Promise<void> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) {
      trackReview("review_prompt_unavailable", target, { ...meta, reason: "not_native" });
      return;
    }
    const mod = await import("@capacitor-community/in-app-review");
    trackReview("review_prompt_view", target, meta);
    trackReview("review_prompt_requested", target, meta);
    await mod.InAppReview.requestReview();
  } catch {
    trackReview("review_prompt_unavailable", target, { ...meta, reason: "request_failed" });
    /* unavailable or platform-throttled */
  }
}

export function reviewPromptSnapshotForState(state: ReviewState, now: number): ReviewPromptSnapshot {
  const history = state.promptHistory || [];
  const last = history[history.length - 1] || 0;
  return {
    eligible: !!state.installAt
      && now - state.installAt >= REVIEW_PROMPT_MIN_INSTALL_AGE_MS
      && (state.sessions || 0) >= REVIEW_PROMPT_MIN_SESSIONS
      && (state.positiveOutcomes || 0) >= 2
      && history.length < MAX_PROMPTS_PER_YEAR
      && (!last || now - last >= PROMPT_GAP_MS),
    lastPromptAt: last,
    promptsThisYear: history.length,
  };
}

export function currentAutomaticGrowthPrompt(): AutomaticGrowthPrompt | null {
  return automaticGrowthPromptThisSession;
}

export function claimAutomaticGrowthPrompt(kind: AutomaticGrowthPrompt): boolean {
  if (automaticGrowthPromptThisSession) return false;
  automaticGrowthPromptThisSession = kind;
  return true;
}

export function resetAutomaticGrowthPromptForTest(): void {
  automaticGrowthPromptThisSession = null;
}

export type ReviewPromptSnapshot = { eligible: boolean; lastPromptAt: number; promptsThisYear: number };

export function reviewPromptSnapshot(now = Date.now()): ReviewPromptSnapshot {
  const state = ensureInstall(read());
  const history = (state.promptHistory || []).filter((at) => now - at < HISTORY_WINDOW_MS);
  return reviewPromptSnapshotForState({ ...state, promptHistory: history }, now);
}

export function noteReviewPositiveOutcome(): void {
  const state = ensureInstall(read());
  state.positiveOutcomes = (state.positiveOutcomes || 0) + 1;
  write(state);
}

async function requestIfEligible(state: ReviewState, target = "automatic"): Promise<boolean> {
  const now = Date.now();
  if (!reviewPromptSnapshotForState(state, now).eligible || !claimAutomaticGrowthPrompt("review")) return false;
  state.promptHistory = [...(state.promptHistory || []), now];
  write(state);
  await requestNativeReview("automatic", {
    sessions: state.sessions || 0,
    positiveOutcomes: state.positiveOutcomes || 0,
    installAgeDays: state.installAt ? Math.floor((now - state.installAt) / DAY_MS) : 0,
    promptsThisYear: state.promptHistory.length,
    trigger: target,
  });
  return true;
}

export async function requestReviewAfterRecordedPositiveOutcome(target: string): Promise<boolean> {
  return requestIfEligible(ensureInstall(read()), target);
}

/** Manual Settings action. It does not alter automatic eligibility beyond spacing. */
export async function requestReviewNow(): Promise<void> {
  const state = ensureInstall(read());
  state.promptHistory = [...(state.promptHistory || []), Date.now()].slice(-MAX_PROMPTS_PER_YEAR);
  write(state);
  trackReview("review_manual_request", "settings", { promptsThisYear: state.promptHistory.length });
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor.getPlatform() === "android") {
      const url = "https://play.google.com/store/apps/details?id=com.getfasti.app";
      trackReview("review_store_open", "google_play");
      const opened = window.open(url, "_blank");
      if (!opened) window.location.href = url;
      return;
    }
  } catch {
    /* fall through to the native prompt */
  }
  await requestNativeReview("manual_settings", { promptsThisYear: state.promptHistory.length });
}

export function noteOnboardingCompleteForReview(): void {
  ensureInstall(read());
  trackAnalyticsEvent({ name: "onboarding_complete", category: "growth", feature: "onboarding", screen: "onboarding" });
}

/** Any genuine value moment (a successful check-in, accepting a friend's shared
 *  schedule, finishing an import) — never a launch-time interruption. `target` is
 *  purely for the analytics trail so we can see which moments actually lead to prompts. */
export async function maybeRequestReviewAfterPositiveOutcome(target: string): Promise<void> {
  noteReviewPositiveOutcome();
  await requestReviewAfterRecordedPositiveOutcome(target);
}

/** A successful tune-in is a genuine value moment, not a launch-time interruption. */
export async function maybeRequestReviewAfterCheckin(): Promise<void> {
  await maybeRequestReviewAfterPositiveOutcome("checkin");
}

/** Called on launch only to count mature usage. It intentionally never opens UI. */
export async function maybeRequestReviewInApp(): Promise<void> {
  const state = ensureInstall(read());
  state.sessions = (state.sessions || 0) + 1;
  write(state);
}
