import { Capacitor } from "@capacitor/core";
import { apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";

type AnalyticsMetaValue = string | number | boolean | null | undefined;

export type AnalyticsEventInput = {
  name: string;
  category?: string;
  feature?: string;
  screen?: string;
  target?: string;
  path?: string;
  meta?: Record<string, AnalyticsMetaValue>;
};

type QueuedAnalyticsEvent = Required<Pick<AnalyticsEventInput, "name">> &
  Omit<AnalyticsEventInput, "name"> & {
    at: string;
  };

const APP_VERSION = (import.meta as any).env?.VITE_APP_VERSION || "1.0.0";
const MAX_BATCH = 24;
const MAX_QUEUE = 80;
const FLUSH_DELAY_MS = 2500;

let initialized = false;
let currentScreen = "unknown";
let queue: QueuedAnalyticsEvent[] = [];
let flushTimer: number | null = null;
let lastClickKey = "";
let lastClickAt = 0;

const sessionId = (() => {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  }
})();

function cleanText(value: unknown, max = 140): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function currentPath(): string {
  try {
    return `${location.pathname || "/"}${location.hash || ""}`.slice(0, 240);
  } catch {
    return "/";
  }
}

function localeCountry(locale: string): string {
  try {
    return new Intl.Locale(locale).region || "";
  } catch {
    const match = locale.match(/[-_]([A-Za-z]{2})(?:[-_]|$)/);
    return match?.[1]?.toUpperCase() || "";
  }
}

function clientContext() {
  const locale = cleanText(typeof navigator !== "undefined" ? navigator.language : "", 40);
  let timezone = "";
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    timezone = "";
  }
  return {
    appVersion: APP_VERSION,
    platform: cleanText(Capacitor.getPlatform?.() || "web", 32),
    locale,
    country: localeCountry(locale),
    timezone: cleanText(timezone, 80),
    viewport: typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "",
    referrer: cleanText(typeof document !== "undefined" ? document.referrer : "", 240),
    userAgent: cleanText(typeof navigator !== "undefined" ? navigator.userAgent : "", 300),
  };
}

function cleanMeta(meta?: Record<string, AnalyticsMetaValue>): Record<string, string | number | boolean> {
  if (!meta) return {};
  const out: Record<string, string | number | boolean> = {};
  for (const [rawKey, rawValue] of Object.entries(meta).slice(0, 18)) {
    const key = cleanText(rawKey, 48).replace(/[^\w:.-]/g, "_");
    if (!key || rawValue == null) continue;
    if (typeof rawValue === "boolean") out[key] = rawValue;
    else if (typeof rawValue === "number" && Number.isFinite(rawValue)) out[key] = Math.round(rawValue * 1000) / 1000;
    else out[key] = cleanText(rawValue, 160);
  }
  return out;
}

function scheduleFlush() {
  if (flushTimer != null || !queue.length) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushAnalytics();
  }, FLUSH_DELAY_MS);
}

export function setAnalyticsScreen(screen: string) {
  currentScreen = cleanText(screen, 80) || "unknown";
}

export function trackAnalyticsEvent(input: AnalyticsEventInput) {
  const name = cleanText(input.name, 80).replace(/[^\w:.-]/g, "_");
  if (!name) return;
  queue.push({
    name,
    at: new Date().toISOString(),
    category: cleanText(input.category || "event", 48),
    feature: cleanText(input.feature || input.screen || currentScreen, 80),
    screen: cleanText(input.screen || currentScreen, 80),
    target: cleanText(input.target || "", 120),
    path: cleanText(input.path || currentPath(), 240),
    meta: cleanMeta(input.meta),
  });
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  scheduleFlush();
}

export async function flushAnalytics() {
  if (!queue.length) return;
  const batch = queue.splice(0, MAX_BATCH);
  try {
    const res = await fetchWithTimeout(`${API_BASE}/api/analytics/track`, {
      method: "POST",
      headers: await apiHeadersAsync({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        sessionId,
        context: clientContext(),
        events: batch,
      }),
      keepalive: batch.length <= 8,
    }, 12_000);
    if (!res.ok) throw new Error(`analytics ${res.status}`);
  } catch {
    // Analytics must never affect the product experience. Drop failed batches.
  } finally {
    if (queue.length) scheduleFlush();
  }
}

function clickLabel(el: Element): string {
  const data = el.getAttribute("data-analytics");
  if (data) return data;
  const aria = el.getAttribute("aria-label");
  if (aria) return aria;
  const title = el.getAttribute("title");
  if (title) return title;
  return cleanText(el.textContent || "", 80);
}

function clickElement(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const formField = target.closest("input, textarea, select, [contenteditable='true']");
  if (formField) return null;
  return target.closest<HTMLElement>("[data-analytics], button, a, [role='button'], [role='menuitem'], [aria-label]");
}

function onDocumentClick(event: MouseEvent) {
  const el = clickElement(event.target);
  if (!el) return;
  const label = clickLabel(el);
  if (!label) return;
  const key = `${currentScreen}:${label}`;
  const now = Date.now();
  if (key === lastClickKey && now - lastClickAt < 800) return;
  lastClickKey = key;
  lastClickAt = now;
  trackAnalyticsEvent({
    name: "ui_click",
    category: "click",
    feature: cleanText(el.getAttribute("data-analytics-feature") || currentScreen, 80),
    target: label,
    meta: {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") || "",
      tour: el.getAttribute("data-tour") || "",
    },
  });
}

export function initAnalyticsTracking(opts: { initialScreen?: string } = {}) {
  if (initialized || typeof window === "undefined" || typeof document === "undefined") return;
  initialized = true;
  if (opts.initialScreen) setAnalyticsScreen(opts.initialScreen);
  trackAnalyticsEvent({ name: "app_open", category: "lifecycle", feature: "app", screen: currentScreen });
  document.addEventListener("click", onDocumentClick, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushAnalytics();
    if (document.visibilityState === "visible") {
      trackAnalyticsEvent({ name: "app_resume", category: "lifecycle", feature: "app", screen: currentScreen });
    }
  });
  window.addEventListener("pagehide", () => void flushAnalytics());
}
