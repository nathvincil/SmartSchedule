export const WIDGET_POMODORO_OPEN_EVENT = "fasti-open-pomodoro";

const PENDING_POMODORO_OPEN_KEY = "fasti:widget:open-pomodoro";
const PENDING_POMODORO_OPEN_MAX_AGE_MS = 5 * 60_000;
export const WIDGET_POMODORO_OPEN_DEDUPE_MS = 3_000;

/** A widget launch can arrive once through the URL router and again through the
 * native pending-action bridge. Treat those as one user action. */
export function shouldHandleWidgetPomodoroOpen(lastHandledAt: number, now = Date.now()): boolean {
  return !Number.isFinite(lastHandledAt)
    || lastHandledAt <= 0
    || now < lastHandledAt
    || now - lastHandledAt >= WIDGET_POMODORO_OPEN_DEDUPE_MS;
}

/** Clear only the request Home actually handled. A newer tap must survive an
 * older Home render finishing. */
export function consumeWidgetPomodoroOpenToken(current: number, handled: number): number {
  return current === handled ? 0 : current;
}

/** Accept the current Pomodoro widget URLs and the previous focus URL so
 * installed widgets from an older build keep working after an app update. */
export function isWidgetPomodoroUrl(value?: string | null): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol.toLowerCase() !== "fasti:" || url.hostname.toLowerCase() !== "widget") return false;
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";
    return path === "/pomodoro"
      || ["/pomodoro/start", "/pomodoro/toggle", "/pomodoro/skip", "/pomodoro/reset"].includes(path)
      || ["/focus/start", "/focus/toggle", "/focus/skip", "/focus/reset"].includes(path);
  } catch {
    return false;
  }
}

/** Preserve the navigation request across a native cold start, then also emit
 * an event for the already-mounted app. */
export function requestWidgetPomodoroOpen(now = Date.now()): void {
  try { localStorage.setItem(PENDING_POMODORO_OPEN_KEY, String(now)); } catch { /* storage unavailable */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(WIDGET_POMODORO_OPEN_EVENT));
}

export function takePendingWidgetPomodoroOpen(now = Date.now()): boolean {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(PENDING_POMODORO_OPEN_KEY);
    localStorage.removeItem(PENDING_POMODORO_OPEN_KEY);
  } catch {
    return false;
  }
  const requestedAt = Number(stored);
  return Number.isFinite(requestedAt)
    && requestedAt > 0
    && now - requestedAt >= -60_000
    && now - requestedAt <= PENDING_POMODORO_OPEN_MAX_AGE_MS;
}
