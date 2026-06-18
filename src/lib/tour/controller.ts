import { create } from "zustand";
import { useStore } from "../store";
import { flowById, type TourStep } from "./flows";

const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };

function emitStep(step: TourStep | undefined) {
  if (!step) return;
  if (typeof window === "undefined") return;
  if (step.tab !== "none") {
    window.dispatchEvent(new CustomEvent("fasti-tour-nav", { detail: { tab: step.tab } }));
  }
  // Open or close the + action menu so action-* anchors exist when needed.
  window.dispatchEvent(new CustomEvent("fasti-tour-action-menu", { detail: { open: !!step.openActionMenu } }));
}

function closeActionMenu() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("fasti-tour-action-menu", { detail: { open: false } }));
}

type TourState = {
  flowId: string | null;
  stepIndex: number;
  steps: TourStep[]; // visible steps after tier/precondition filtering
  start: (flowId: string) => void;
  next: () => void;
  prev: () => void;
  goTo: (i: number) => void;
  stop: (completed: boolean) => void;
};

export const useTour = create<TourState>((set, get) => ({
  flowId: null,
  stepIndex: 0,
  steps: [],

  start: (flowId) => {
    const flow = flowById(flowId);
    if (!flow) return;
    const tier = useStore.getState().tier;
    const rank = TIER_RANK[tier] ?? 0;
    const steps = flow.steps.filter((s) => {
      if (s.requireTier && rank < (TIER_RANK[s.requireTier] ?? 0)) return false;
      if (s.precondition && !s.precondition()) return false;
      return true;
    });
    if (!steps.length) return;
    set({ flowId, stepIndex: 0, steps });
    emitStep(steps[0]);
  },

  next: () => {
    const { stepIndex, steps } = get();
    const i = stepIndex + 1;
    if (i >= steps.length) {
      get().stop(true);
      return;
    }
    set({ stepIndex: i });
    emitStep(steps[i]);
  },

  prev: () => {
    const { stepIndex, steps } = get();
    const i = Math.max(0, stepIndex - 1);
    set({ stepIndex: i });
    emitStep(steps[i]);
  },

  goTo: (i) => {
    const { steps } = get();
    if (i < 0 || i >= steps.length) return;
    set({ stepIndex: i });
    emitStep(steps[i]);
  },

  stop: (completed) => {
    const { flowId } = get();
    closeActionMenu();
    if (completed && flowId) {
      try {
        useStore.getState().markFlowSeen(flowId);
      } catch {
        /* persistence is best-effort */
      }
    }
    set({ flowId: null, stepIndex: 0, steps: [] });

    // After the welcome tour, hand off to the import walkthrough: run it inline if
    // the import is already done, otherwise defer it and let the watcher resume it.
    if (completed && flowId === "welcome-tour") {
      const job = findActiveImport();
      if (job?.status === "ready") {
        setTimeout(() => get().start("import-demo"), 350);
      } else if (job?.status === "uploading") {
        try { useStore.getState().setPendingImportDemo(true); } catch { /* best-effort */ }
        setTimeout(() => get().start("import-deferred"), 350);
      }
    }
  },
}));

/** The schedule import the tour cares about: the most recent one the user hasn't
 *  accepted or dismissed yet (i.e. the onboarding import), still running or ready. */
export function findActiveImport() {
  try {
    const jobs = useStore.getState().importJobs || [];
    return jobs.find((j) => !j.accepted && !j.dismissed && (j.status === "uploading" || j.status === "ready")) || null;
  } catch {
    return null;
  }
}
