import type { ImportJobStatus } from "./importJob";

/** Version identifiers for the local/testing activation pass. Historical events
 * keep their original metadata; new events can be joined without guessing which
 * onboarding and paywall copy a person saw. */
export const ONBOARDING_FLOW_VERSION = "guided-feature-tour-v2";
export const ONBOARDING_PAYWALL_VERSION = "pro-intent-quarterly-no-trial-v3";

export type OnboardingDraft = {
  version: 1;
  step: number;
  role: string;
  areas: string[];
  challenge: string;
  importChoice: string;
  importJobId: string | null;
  discoveryPage?: number;
  savedAt: number;
};

const DRAFT_KEY_PREFIX = "fasti-onboarding-draft-v1:";
function draftStorage(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}
export function loadOnboardingDraft(owner = "anonymous"): OnboardingDraft | null {
  const raw = draftStorage()?.getItem(`${DRAFT_KEY_PREFIX}${owner}`);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<OnboardingDraft>;
    if (value.version !== 1 || !Array.isArray(value.areas) || typeof value.step !== "number") return null;
    return {
      version: 1,
      step: Math.max(0, Math.min(3, Math.floor(value.step))),
      role: typeof value.role === "string" ? value.role : "general",
      areas: value.areas.filter((item): item is string => typeof item === "string").slice(0, 8),
      challenge: typeof value.challenge === "string" ? value.challenge : "balance",
      importChoice: typeof value.importChoice === "string" ? value.importChoice : "other",
      importJobId: typeof value.importJobId === "string" ? value.importJobId : null,
      discoveryPage: typeof value.discoveryPage === "number" ? Math.max(0, Math.min(3, Math.floor(value.discoveryPage))) : 0,
      savedAt: typeof value.savedAt === "number" ? value.savedAt : 0,
    };
  } catch { return null; }
}
export function saveOnboardingDraft(owner: string, draft: Omit<OnboardingDraft, "version" | "savedAt">): void {
  try { draftStorage()?.setItem(`${DRAFT_KEY_PREFIX}${owner}`, JSON.stringify({ ...draft, version: 1, savedAt: Date.now() })); } catch { /* storage is optional */ }
}
export function clearOnboardingDraft(owner = "anonymous"): void {
  try { draftStorage()?.removeItem(`${DRAFT_KEY_PREFIX}${owner}`); } catch { /* storage is optional */ }
}

export type OnboardingResultState =
  | "questions"
  | "processing"
  | "error"
  | "empty"
  | "preview"
  | "unselected"
  | "skipped";

export function onboardingResultState(input: {
  jobStatus?: ImportJobStatus;
  resultCount: number;
  selectedCount: number;
  hasJob: boolean;
  showExample: boolean;
  step: "questions" | "ready";
}): OnboardingResultState {
  if (input.step === "questions") return "questions";
  if (!input.hasJob) return "skipped";
  if (input.jobStatus === "uploading") return "processing";
  if (input.jobStatus === "error") return "error";
  if (input.jobStatus !== "ready" || input.resultCount === 0) return "empty";
  if (input.selectedCount === 0) return "unselected";
  return "preview";
}

export function first24hStageMeta(stage: string, extra: Record<string, string | number | boolean | null | undefined> = {}) {
  return { onboardingFlowVersion: ONBOARDING_FLOW_VERSION, stage, ...extra };
}
