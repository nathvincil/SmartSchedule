import { useId, useLayoutEffect, useSyncExternalStore } from "react";

export type PriorityPanelKind = "paywall" | "tour" | "guide" | "whats-new";

export type PanelRequest = {
  id: string;
  kind: PriorityPanelKind;
  order: number;
};

const PRIORITY: Record<PriorityPanelKind, number> = {
  tour: 500,
  guide: 450,
  paywall: 400,
  "whats-new": 100,
};

const requests = new Map<string, PanelRequest>();
const listeners = new Set<() => void>();
let requestOrder = 0;
let activeId = "";
let activeKind: PriorityPanelKind | null = null;

export function selectPriorityPanel(entries: readonly PanelRequest[]): PanelRequest | null {
  return [...entries].sort((a, b) => {
    const priorityDifference = PRIORITY[b.kind] - PRIORITY[a.kind];
    return priorityDifference || a.order - b.order;
  })[0] || null;
}

function publishSelection() {
  const next = selectPriorityPanel([...requests.values()]);
  const nextId = next?.id || "";
  const nextKind = next?.kind || null;
  if (nextId === activeId && nextKind === activeKind) return;
  activeId = nextId;
  activeKind = nextKind;
  listeners.forEach((listener) => listener());
}

function setPanelRequest(id: string, kind: PriorityPanelKind, requested: boolean) {
  if (!requested) {
    requests.delete(id);
    publishSelection();
    return;
  }

  const existing = requests.get(id);
  requests.set(id, {
    id,
    kind,
    order: existing?.order ?? ++requestOrder,
  });
  publishSelection();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getActiveId = () => activeId;
const getActiveKind = () => activeKind;

/**
 * Queues interruptive surfaces behind one shared priority decision. A requested
 * panel stays queued and becomes visible automatically when higher-priority UI closes.
 * The quick-tour prompt and active walkthrough deliberately outrank monetization,
 * keeping the whole tour lifecycle uninterrupted until the user finishes or exits.
 */
export function usePriorityPanel(requested: boolean, kind: PriorityPanelKind): boolean {
  const id = useId();
  const selectedId = useSyncExternalStore(subscribe, getActiveId, getActiveId);

  useLayoutEffect(() => {
    setPanelRequest(id, kind, requested);
    return () => setPanelRequest(id, kind, false);
  }, [id, kind, requested]);

  return requested && selectedId === id;
}

export function useActivePriorityPanelKind(): PriorityPanelKind | null {
  return useSyncExternalStore(subscribe, getActiveKind, getActiveKind);
}
