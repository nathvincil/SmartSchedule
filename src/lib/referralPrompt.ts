// Referral prompting mirrors review.ts: mature use only, one versioned storage
// record, a rolling-year cap, wide spacing, and analytics for every shown outcome.
import { trackAnalyticsEvent } from "./analytics";
import {
  claimAutomaticGrowthPrompt,
  currentAutomaticGrowthPrompt,
  noteReviewPositiveOutcome,
  requestReviewAfterRecordedPositiveOutcome,
  reviewPromptSnapshot,
  type ReviewPromptSnapshot,
} from "./review";

const KEY = "fasti-referral-prompt-v1";
const DAY_MS = 24 * 60 * 60 * 1000;
export const REFERRAL_PROMPT_MIN_INSTALL_AGE_MS = 7 * DAY_MS;
export const REFERRAL_PROMPT_GAP_MS = 14 * DAY_MS;
export const REFERRAL_PROMPT_HISTORY_WINDOW_MS = 365 * DAY_MS;
export const REFERRAL_PROMPT_MAX_PER_YEAR = 12;

export type ReferralPromptTarget = "import_accepted" | "share_accepted" | "proposal_accepted" | "healthy_week";
export type ReferralPromptState = {
  installAt?: number;
  sessions?: number;
  positiveOutcomes?: number;
  promptHistory?: number[];
};
export type GrowthPromptCandidate = { eligible: boolean; lastPromptAt: number; promptsThisYear: number };
export type GrowthPromptChoice = "referral" | "review" | null;

function read(): ReferralPromptState {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}"); }
  catch { return {}; }
}

function write(state: ReferralPromptState): void {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch { /* storage unavailable */ }
}

function trackReferralPrompt(name: string, target: string, meta: Record<string, string | number | boolean | null | undefined> = {}): void {
  trackAnalyticsEvent({
    name,
    category: "growth",
    feature: "referral_prompt",
    screen: "referral_prompt",
    target,
    meta,
  });
}

function ensureInstall(state: ReferralPromptState, now = Date.now()): ReferralPromptState {
  if (!state.installAt) state.installAt = now;
  state.promptHistory = (state.promptHistory || []).filter((at) => now - at < REFERRAL_PROMPT_HISTORY_WINDOW_MS);
  write(state);
  return state;
}

export function referralPromptSnapshot(state: ReferralPromptState, now: number): GrowthPromptCandidate {
  const history = (state.promptHistory || []).filter((at) => now - at < REFERRAL_PROMPT_HISTORY_WINDOW_MS);
  const lastPromptAt = history[history.length - 1] || 0;
  return {
    eligible: !!state.installAt
      && now - state.installAt >= REFERRAL_PROMPT_MIN_INSTALL_AGE_MS
      && (state.sessions || 0) >= 5
      && (state.positiveOutcomes || 0) >= 2
      && history.length < REFERRAL_PROMPT_MAX_PER_YEAR
      && (!lastPromptAt || now - lastPromptAt >= REFERRAL_PROMPT_GAP_MS),
    lastPromptAt,
    promptsThisYear: history.length,
  };
}

function stableChoiceSeed(target: string): number {
  let hash = 2166136261;
  for (let i = 0; i < target.length; i++) {
    hash ^= target.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Older last-show wins. Exact ties use a stable target hash, never a hardcoded default. */
export function chooseGrowthPrompt(referral: GrowthPromptCandidate, review: ReviewPromptSnapshot, target: string, alreadyShown: "review" | "referral" | null = null): GrowthPromptChoice {
  if (alreadyShown) return null;
  if (!referral.eligible) return review.eligible ? "review" : null;
  if (!review.eligible) return "referral";
  if (referral.lastPromptAt !== review.lastPromptAt) return referral.lastPromptAt < review.lastPromptAt ? "referral" : "review";
  if (referral.promptsThisYear !== review.promptsThisYear) return referral.promptsThisYear < review.promptsThisYear ? "referral" : "review";
  return stableChoiceSeed(target) % 2 === 0 ? "referral" : "review";
}

/** Called on launch only to count mature usage. It intentionally never opens UI. */
export function noteReferralPromptSession(): void {
  const state = ensureInstall(read());
  state.sessions = (state.sessions || 0) + 1;
  write(state);
}

export async function maybeShowReferralPrompt(target: ReferralPromptTarget): Promise<GrowthPromptChoice> {
  const now = Date.now();
  const state = ensureInstall(read(), now);
  state.positiveOutcomes = (state.positiveOutcomes || 0) + 1;
  write(state);
  noteReviewPositiveOutcome();

  const referral = referralPromptSnapshot(state, now);
  const review = reviewPromptSnapshot(now);
  const choice = chooseGrowthPrompt(referral, review, target, currentAutomaticGrowthPrompt());
  if (choice === "review") {
    return await requestReviewAfterRecordedPositiveOutcome(target) ? "review" : null;
  }
  if (choice !== "referral" || !claimAutomaticGrowthPrompt("referral")) return null;

  state.promptHistory = [...(state.promptHistory || []), now];
  write(state);
  trackReferralPrompt("referral_prompt_view", target, {
    sessions: state.sessions || 0,
    positiveOutcomes: state.positiveOutcomes || 0,
    installAgeDays: state.installAt ? Math.floor((now - state.installAt) / DAY_MS) : 0,
    promptsThisYear: state.promptHistory.length,
  });
  try {
    window.dispatchEvent(new CustomEvent("fasti:referral-prompt", { detail: { target } }));
  } catch {
    trackReferralPrompt("referral_prompt_unavailable", target, { reason: "ui_unavailable" });
  }
  return "referral";
}

export function trackReferralPromptOutcome(outcome: "dismissed" | "shared" | "copied", target: string): void {
  trackReferralPrompt(`referral_prompt_${outcome}`, target, { outcome });
}
