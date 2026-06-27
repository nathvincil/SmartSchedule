import { Capacitor } from "@capacitor/core";

// The deployed backend (public Cloud Run URL — not a secret).
const PROD_API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";

/**
 * Resolve the API origin every network call uses.
 *
 * - If VITE_API_BASE is baked in (the normal production build), use it.
 * - Otherwise, on a native or production web build, HARD fall back to production. A native build must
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
  if (env.PROD) return PROD_API_BASE;
  return "";
}

export const API_BASE = resolveApiBase();

/**
 * fetch() that always aborts after `ms`. A bare fetch can hang indefinitely when the
 * OS suspends the webview (backgrounding) or the network stalls — and a try/catch
 * cannot rescue a promise that never settles, so the UI's "busy" flag stays stuck.
 * Every network call must use this (or its own AbortController) so it always settles.
 * If the caller passes its own signal, that wins.
 */
export async function fetchWithTimeout(input: string, init: RequestInit = {}, ms = 30000): Promise<Response> {
  if (init.signal) return fetch(input, init);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
