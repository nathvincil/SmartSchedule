import type { WorkProfile } from "./types";

const EMPTY_WORK_PROFILES: WorkProfile[] = [];

// Zustand selectors must return a stable snapshot. Legacy cloud payloads can omit
// workProfiles, so allocating [] inside a selector causes React to render forever.
export function selectSchedulePreviewWorkProfiles(state: { investmentProfile: { workProfiles?: WorkProfile[] } }): WorkProfile[] {
  return state.investmentProfile.workProfiles ?? EMPTY_WORK_PROFILES;
}
