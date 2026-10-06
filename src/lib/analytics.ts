import { Capacitor } from "@capacitor/core";
import { GROWTH_EXPERIENCE_VERSION } from "./growthCopy";
import { analyticsSafeUrl } from "./analyticsPrivacy";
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

const APP_VERSION = (import.meta as any).env?.VITE_APP_VERSION || "1.6.1";
const APP_MARKETING_VERSION = (import.meta as any).env?.VITE_APP_MARKETING_VERSION || APP_VERSION;
const APP_BUILD = (import.meta as any).env?.VITE_APP_BUILD || "";
const GA_MEASUREMENT_ID = String((import.meta as any).env?.VITE_GA_MEASUREMENT_ID || "").trim();
const MAX_BATCH = 24;
const MAX_QUEUE = 160;
const MAX_PERSISTED_QUEUE = 160;
const FLUSH_DELAY_MS = 2500;
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60000;
const ATTRIBUTION_KEY = "fasti-attribution";
const ENVIRONMENT_KEY = "fasti-analytics-env";
const QUEUE_STORAGE_KEY = "fasti-analytics-queue-v1";
const GA_ID_RE = /^G-[A-Z0-9]+$/i;

// The build's store environment ("sandbox" = TestFlight/sandbox tester, which
// the admin dashboard hides from real-user metrics). Learned from RevenueCat's
// isSandbox flag and persisted, so it applies to this install's later events —
// including app opens that happen before any purchase. Empty until known.
let analyticsEnvironment: "sandbox" | "production" | "" = (() => {
  try {
    const stored = localStorage.getItem(ENVIRONMENT_KEY);
    return stored === "sandbox" || stored === "production" ? stored : "";
  } catch {
    return "";
  }
})();

/** Record the store environment for this install so every analytics event can be
 * classified real vs sandbox/test. Sandbox is sticky — once an install is seen
 * as a sandbox tester it stays flagged (a tester doesn't become a real user). */
export function setAnalyticsEnvironment(env: "sandbox" | "production") {
  if (analyticsEnvironment === "sandbox") return; // sandbox wins, never downgrade
  if (env !== "sandbox" && env !== "production") return;
  if (analyticsEnvironment === env) return;
  analyticsEnvironment = env;
  try {
    localStorage.setItem(ENVIRONMENT_KEY, env);
  } catch {
    /* storage may be unavailable */
  }
}

let initialized = false;
let currentScreen = "unknown";
let queue: QueuedAnalyticsEvent[] = [];
let flushTimer: number | null = null;
let flushing = false;
let failedFlushes = 0;
let lastClickKey = "";
let lastClickAt = 0;
let gaInitialized = false;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    FASTI_GA_BOOTSTRAPPED?: boolean;
  }
}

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
    return analyticsSafeUrl(location.pathname || "/").slice(0, 240);
  } catch {
    return "/";
  }
}

function currentUrlPath(): string {
  try {
    return analyticsSafeUrl(location.pathname || "/").slice(0, 320);
  } catch {
    return "/";
  }
}

function readStoredJson(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredJson(key: string, value: Record<string, string>) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable */
  }
}

function isQueuedAnalyticsEvent(value: unknown): value is QueuedAnalyticsEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Partial<QueuedAnalyticsEvent>;
  return !!cleanText(event.name, 80) && !!cleanText(event.at, 64);
}

function readPersistedQueue(): QueuedAnalyticsEvent[] {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isQueuedAnalyticsEvent).slice(-MAX_PERSISTED_QUEUE);
  } catch {
    return [];
  }
}

function persistQueue() {
  try {
    const compact = queue.slice(-MAX_PERSISTED_QUEUE);
    if (!compact.length) {
      localStorage.removeItem(QUEUE_STORAGE_KEY);
      return;
    }
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    /* storage may be unavailable */
  }
}

function hydratePersistedQueue() {
  const persisted = readPersistedQueue();
  if (!persisted.length) return;
  const seen = new Set(queue.map((event) => `${event.at}:${event.name}:${event.screen || ""}:${event.target || ""}`));
  queue = [
    ...persisted.filter((event) => !seen.has(`${event.at}:${event.name}:${event.screen || ""}:${event.target || ""}`)),
    ...queue,
  ].slice(-MAX_PERSISTED_QUEUE);
  persistQueue();
}

function attributionFromUrl(): Record<string, string> {
  try {
    const params = new URLSearchParams(location.search || "");
    const out: Record<string, string> = {};
    for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref", "partner"]) {
      const value = cleanText(params.get(key), 120);
      if (value) out[key] = value;
    }
    if (params.has("gclid")) out.click_id_google = "present";
    if (params.has("fbclid")) out.click_id_meta = "present";
    if (params.has("ttclid")) out.click_id_tiktok = "present";
    return out;
  } catch {
    return {};
  }
}

function currentAttribution(): Record<string, string> {
  const incoming = attributionFromUrl();
  const stored = readStoredJson(ATTRIBUTION_KEY);
  const now = new Date().toISOString();
  const landing = currentUrlPath();
  const next = { ...stored };
  if (!stored.firstTouchedAt) {
    // Freeze the initial touch even when it is direct/organic and has no UTM
    // params. Otherwise a later campaign click can be mistaken for acquisition.
    next.firstTouchedAt = now;
    next.firstLanding = landing;
    try {
      const firstReferrer = typeof document !== "undefined" && document.referrer
        ? new URL(document.referrer).hostname.replace(/^www\./, "")
        : "";
      if (firstReferrer) next.firstReferrer = firstReferrer;
    } catch {
      /* ignore malformed referrer URLs */
    }
    for (const [key, value] of Object.entries(incoming)) next[`first_${key}`] = value;
  }
  if (Object.keys(incoming).length) {
    const touch = {
      ...incoming,
      landing,
      touchedAt: now,
    };
    for (const [key, value] of Object.entries(touch)) next[`last_${key}`] = value;
  }
  if (JSON.stringify(next) !== JSON.stringify(stored)) writeStoredJson(ATTRIBUTION_KEY, next);
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...next, ...incoming })) {
    if (value) merged[key] = cleanText(value, 160);
  }
  return merged;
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
    appMarketingVersion: APP_MARKETING_VERSION,
    appBuild: APP_BUILD,
    platform: cleanText(Capacitor.getPlatform?.() || "web", 32),
    locale,
    country: localeCountry(locale),
    timezone: cleanText(timezone, 80),
    viewport: typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "",
    referrer: cleanText(analyticsSafeUrl(typeof document !== "undefined" ? document.referrer : ""), 240),
    userAgent: cleanText(typeof navigator !== "undefined" ? navigator.userAgent : "", 300),
    environment: analyticsEnvironment,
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

function isNativeSurface(): boolean {
  try {
    return !!Capacitor.isNativePlatform?.();
  } catch {
    return false;
  }
}

function initGoogleAnalytics() {
  if (gaInitialized || typeof window === "undefined" || typeof document === "undefined") return;
  if (!GA_ID_RE.test(GA_MEASUREMENT_ID) || isNativeSurface()) return;
  gaInitialized = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtagShim(...args: unknown[]) {
    window.dataLayer?.push(args);
  };
  if (window.FASTI_GA_BOOTSTRAPPED) return;
  window.FASTI_GA_BOOTSTRAPPED = true;
  window.gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "granted",
  });
  window.gtag("js", new Date());
  window.gtag("config", GA_MEASUREMENT_ID, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    anonymize_ip: true,
  });
  const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
  const hasScript = Array.from(document.scripts).some((script) => script.src === expectedSrc);
  if (!hasScript) {
    const script = document.createElement("script");
    script.async = true;
    script.src = expectedSrc;
    document.head.appendChild(script);
  }
}

function gaEventName(name: string): string {
  return cleanText(name, 40).replace(/[^\w]/g, "_") || "event";
}

function gaParams(event: QueuedAnalyticsEvent): Record<string, string | number | boolean> {
  const meta = cleanMeta(event.meta);
  const params: Record<string, string | number | boolean> = {
    event_category: cleanText(event.category || "event", 48),
    event_label: cleanText(event.target || event.feature || event.screen || event.name, 100),
    screen_name: cleanText(event.screen || currentScreen, 80),
    feature: cleanText(event.feature || "", 80),
    target: cleanText(event.target || "", 100),
    page_path: cleanText(event.path || currentPath(), 240),
    app_version: APP_VERSION,
    app_build: APP_BUILD,
    platform: cleanText(Capacitor.getPlatform?.() || "web", 32),
  };
  for (const [key, value] of Object.entries(meta)) {
    const safeKey = cleanText(key, 40).replace(/[^\w]/g, "_");
    if (!safeKey || safeKey in params) continue;
    params[safeKey] = value;
  }
  return params;
}

function sendGoogleAnalyticsEvent(event: QueuedAnalyticsEvent) {
  initGoogleAnalytics();
  if (!gaInitialized || !window.gtag) return;
  window.gtag("event", gaEventName(event.name), gaParams(event));
}

function scheduleFlush(delayMs = FLUSH_DELAY_MS) {
  if (flushTimer != null || !queue.length) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushAnalytics();
  }, delayMs);
}

export function setAnalyticsScreen(screen: string) {
  currentScreen = cleanText(screen, 80) || "unknown";
}

export function trackAnalyticsEvent(input: AnalyticsEventInput) {
  const name = cleanText(input.name, 80).replace(/[^\w:.-]/g, "_");
  if (!name) return;
  // Reserve the version's place before the metadata cap, even for richly
  // attributed sessions. Caller metadata must not relabel this experience.
  const meta = { experienceVersion: GROWTH_EXPERIENCE_VERSION, ...input.meta, ...currentAttribution() };
  meta.experienceVersion = GROWTH_EXPERIENCE_VERSION;
  const event = {
    name,
    at: new Date().toISOString(),
    category: cleanText(input.category || "event", 48),
    feature: cleanText(input.feature || input.screen || currentScreen, 80),
    screen: cleanText(input.screen || currentScreen, 80),
    target: cleanText(input.target || "", 120),
    path: cleanText(analyticsSafeUrl(input.path || currentPath()), 240),
    meta: cleanMeta(meta),
  };
  queue.push(event);
  sendGoogleAnalyticsEvent(event);
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  persistQueue();
  scheduleFlush();
}

export async function flushAnalytics() {
  if (flushing || !queue.length) return;
  flushing = true;
  const batch = queue.slice(0, MAX_BATCH);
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
    queue = queue.slice(batch.length);
    failedFlushes = 0;
    persistQueue();
  } catch {
    // Analytics must never affect the product experience. Keep failed batches
    // locally and retry later so offline launches don't disappear.
    failedFlushes += 1;
    persistQueue();
  } finally {
    flushing = false;
    if (queue.length) {
      const retryDelay = failedFlushes
        ? Math.min(RETRY_MAX_MS, RETRY_BASE_MS * (2 ** Math.min(failedFlushes - 1, 4)))
        : FLUSH_DELAY_MS;
      scheduleFlush(retryDelay);
    }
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
  initGoogleAnalytics();
  hydratePersistedQueue();
  if (queue.length) scheduleFlush(400);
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
  window.addEventListener("online", () => scheduleFlush(250));
}
