import { Capacitor } from "@capacitor/core";

// The deployed backend (public Cloud Run URL — not a secret).
const PROD_API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";

/**
 * Resolve the API origin every network call uses.
 *
 * - If VITE_API_BASE is baked in (the normal production build), use it.
 * - Otherwise, on a native build, HARD fall back to production. A native build must
 *   never use a relative path: `fetch("/api/…")` resolves against the webview origin
 *   (`capacitor://localhost` / `https://localhost`), which has no server — that's the
 *   "server offline / uploads forever" failure when an env wasn't baked in. There is
 *   no local server on a phone, so there must be no local fallback there.
 * - On the web (dev), keep "" so Vite's dev proxy forwards /api to the local server.
 */
function resolveApiBase(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env || {};
  const configured = (env.VITE_API_BASE || "").replace(/\/$/, "");
  if (configured) return configured;
  try {
    if (Capacitor?.isNativePlatform?.()) return PROD_API_BASE;
  } catch {
    /* Capacitor unavailable → treat as web */
  }
  return "";
}

export const API_BASE = resolveApiBase();
