import { apiHeaders } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";

const APP_VERSION = (import.meta as any).env?.VITE_APP_VERSION || "1.6.1";

/** Best-effort crash report from an ErrorBoundary. Never throws — reporting a
 *  crash must never itself become a second crash or a visible failure. */
export function reportClientError(input: { message: string; stack?: string; componentStack?: string; label?: string; page?: string }): void {
  try {
    void fetchWithTimeout(`${API_BASE}/api/client-error`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json", "X-SS-Version": APP_VERSION }),
      body: JSON.stringify({
        message: input.message.slice(0, 500),
        stack: (input.stack || "").slice(0, 4000),
        componentStack: (input.componentStack || "").slice(0, 4000),
        label: input.label || "app",
        page: input.page || (typeof window !== "undefined" ? window.location?.pathname : "") || "",
        platform: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
        appVersion: APP_VERSION,
      }),
    }, 8_000).catch(() => {});
  } catch {
    /* never let crash reporting itself throw */
  }
}
