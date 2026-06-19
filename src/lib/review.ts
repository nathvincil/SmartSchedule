// Store-review prompting.
//
// Cadence we want, without ever being spammy:
//   • after the user's first full day with the app
//   • after their first tune-in (check-in)
//   • then, at most once a week — triggered from EITHER the tune-in or general
//     app usage, whichever comes first
//
// A hard MIN_GAP between any two prompts guarantees two surfaces can never fire
// on the same day. The OS additionally throttles how often the prompt really
// shows, so being conservative here costs us nothing.

const KEY = "fasti-review-v2";
type ReviewState = {
  installAt?: number;
  firstDayDone?: boolean;
  firstCheckinDone?: boolean;
  lastPromptAt?: number;
  prompts?: number[]; // timestamps of recent automatic prompts (for the yearly ceiling)
};

function read(): ReviewState {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}
function write(s: ReviewState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage unavailable */
  }
}

async function requestNativeReview(): Promise<void> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;
    const mod = await import("@capacitor-community/in-app-review");
    await mod.InAppReview.requestReview();
  } catch {
    /* native review unavailable / OS throttled — silently skip */
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
// No two prompts closer than this — keeps tune-in + general triggers from ever
// landing the same day, and keeps the whole thing from feeling pushy.
const MIN_GAP_MS = 3 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;
// Hard ceiling on AUTOMATIC prompts, so we never lean on the OS throttle alone and
// the app never feels naggy. Matches Apple's own 3-per-365-days cap; the manual
// "Rate the app" button in Settings is exempt.
const MAX_AUTO_PROMPTS_PER_YEAR = 3;

function underYearlyCap(s: ReviewState, now: number): boolean {
  return (s.prompts || []).filter((t) => now - t < YEAR_MS).length < MAX_AUTO_PROMPTS_PER_YEAR;
}

/** Stamp install time the first time we ever run. */
function ensureInstall(s: ReviewState): ReviewState {
  if (!s.installAt) {
    s.installAt = Date.now();
    write(s);
  }
  return s;
}

/** True if enough time has passed since the last prompt to ask again. */
function spaced(s: ReviewState, now: number): boolean {
  return !s.lastPromptAt || now - s.lastPromptAt >= MIN_GAP_MS;
}

async function fire(s: ReviewState, now: number): Promise<void> {
  if (!underYearlyCap(s, now)) return; // never exceed the yearly ceiling for auto-prompts
  s.lastPromptAt = now;
  s.prompts = [...(s.prompts || []).filter((t) => now - t < YEAR_MS), now];
  write(s);
  await requestNativeReview();
}

/** Manual "Rate the app" from Settings — always attempts the native prompt and
 *  resets the spacing clock so an automatic prompt won't double up right after. */
export async function requestReviewNow(): Promise<void> {
  const s = ensureInstall(read());
  s.lastPromptAt = Date.now();
  s.firstDayDone = true;
  write(s);
  await requestNativeReview();
}

/** Start the automatic-review clock when onboarding is actually complete. */
export function noteOnboardingCompleteForReview(): void {
  ensureInstall(read());
}

/** Call right after a check-in (tune-in) is recorded. */
export async function maybeRequestReviewAfterCheckin(): Promise<void> {
  const s = ensureInstall(read());
  const now = Date.now();
  // First tune-in ever → ask (unless a prompt just happened, e.g. day-1).
  if (!s.firstCheckinDone) {
    s.firstCheckinDone = true;
    write(s);
    if (spaced(s, now)) await fire(s, now);
    return;
  }
  // Otherwise weekly, respecting the spacing guard.
  if (spaced(s, now) && (!s.lastPromptAt || now - s.lastPromptAt >= WEEK_MS)) {
    await fire(s, now);
  }
}

/** Call on general app usage (e.g. opening Home). Handles the day-1 prompt and
 *  the weekly general-usage cadence. Safe to call every launch. */
export async function maybeRequestReviewInApp(): Promise<void> {
  const s = ensureInstall(read());
  const now = Date.now();
  // Hold off until the user has had the app for a full day.
  if (s.installAt && now - s.installAt < DAY_MS) return;
  // First full day → ask once (if not already prompted very recently).
  if (!s.firstDayDone) {
    s.firstDayDone = true;
    write(s);
    if (spaced(s, now)) await fire(s, now);
    return;
  }
  // Then weekly, respecting the spacing guard.
  if (spaced(s, now) && (!s.lastPromptAt || now - s.lastPromptAt >= WEEK_MS)) {
    await fire(s, now);
  }
}
