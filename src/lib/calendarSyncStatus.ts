type SyncStatus = { phase: "idle" | "running" | "completed" | "failed"; startedAt?: number; finishedAt?: number };
let status: SyncStatus = { phase: "idle" };
const listeners = new Set<() => void>();
export const readCalendarSyncStatus = () => status;
export const subscribeCalendarSyncStatus = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function reportCalendarSyncStatus(phase: SyncStatus["phase"]) {
  status = { phase, startedAt: phase === "running" ? Date.now() : status.startedAt, ...(phase === "running" ? {} : { finishedAt: Date.now() }) };
  listeners.forEach((listener) => listener());
}
