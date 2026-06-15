/**
 * Lightweight sync tracer. OFF by default (zero overhead). Turn it on from the Safari Web
 * Inspector console on a device:
 *
 *     localStorage.setItem("fastiSyncDebug", "1")
 *
 * …then reproduce. Every calendar/cloud sync write prints a `[SYNC]` line with a timestamp,
 * so an oscillation shows up as the same tag repeating every couple of seconds — which tells
 * us exactly which subsystem is looping. Turn it off with:
 *
 *     localStorage.removeItem("fastiSyncDebug")
 */
function enabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem("fastiSyncDebug") === "1";
  } catch {
    return false;
  }
}

/** Re-read the flag (call after the user flips it without reloading). */
export function refreshSyncDebug(): void {
  /* retained for older console instructions; syncLog now reads live every time */
}

export function syncLog(tag: string, data?: Record<string, unknown>): void {
  if (!enabled()) return;
  const t = new Date().toISOString().slice(11, 23);
  // eslint-disable-next-line no-console
  console.log(`[SYNC ${t}] ${tag}`, data ? JSON.stringify(data) : "");
}
