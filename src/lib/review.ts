// Store-review prompting deliberately follows the stricter common denominator:
// ask only after repeat value, never on launch, and leave months between attempts.

const KEY = "fasti-review-v3";
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_INSTALL_AGE_MS = 7 * DAY_MS;
const PROMPT_GAP_MS = 120 * DAY_MS;
const HISTORY_WINDOW_MS = 365 * DAY_MS;
const MAX_PROMPTS_PER_YEAR = 3;

type ReviewState = {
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

function ensureInstall(state: ReviewState): ReviewState {
  if (!state.installAt) state.installAt = Date.now();
  state.promptHistory = (state.promptHistory || []).filter((at) => Date.now() - at < HISTORY_WINDOW_MS);
  write(state);
  return state;
}

async function requestNativeReview(): Promise<void> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;
    const mod = await import("@capacitor-community/in-app-review");
    await mod.InAppReview.requestReview();
  } catch {
    /* unavailable or platform-throttled */
  }
}

function eligible(state: ReviewState, now: number): boolean {
  const history = state.promptHistory || [];
  const last = history[history.length - 1] || 0;
  return !!state.installAt
    && now - state.installAt >= MIN_INSTALL_AGE_MS
    && (state.sessions || 0) >= 5
    && (state.positiveOutcomes || 0) >= 2
    && history.length < MAX_PROMPTS_PER_YEAR
    && (!last || now - last >= PROMPT_GAP_MS);
}

async function requestIfEligible(state: ReviewState): Promise<void> {
  const now = Date.now();
  if (!eligible(state, now)) return;
  state.promptHistory = [...(state.promptHistory || []), now];
  write(state);
  await requestNativeReview();
}

/** Manual Settings action. It does not alter automatic eligibility beyond spacing. */
export async function requestReviewNow(): Promise<void> {
  const state = ensureInstall(read());
  state.promptHistory = [...(state.promptHistory || []), Date.now()].slice(-MAX_PROMPTS_PER_YEAR);
  write(state);
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (Capacitor.getPlatform() === "android") {
      const url = "https://play.google.com/store/apps/details?id=com.getfasti.app";
      const opened = window.open(url, "_blank");
      if (!opened) window.location.href = url;
      return;
    }
  } catch {
    /* fall through to the native prompt */
  }
  await requestNativeReview();
}

export function noteOnboardingCompleteForReview(): void {
  ensureInstall(read());
}

/** A successful tune-in is a genuine value moment, not a launch-time interruption. */
export async function maybeRequestReviewAfterCheckin(): Promise<void> {
  const state = ensureInstall(read());
  state.positiveOutcomes = (state.positiveOutcomes || 0) + 1;
  write(state);
  await requestIfEligible(state);
}

/** Called on launch only to count mature usage. It intentionally never opens UI. */
export async function maybeRequestReviewInApp(): Promise<void> {
  const state = ensureInstall(read());
  state.sessions = (state.sessions || 0) + 1;
  write(state);
}
