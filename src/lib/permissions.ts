import { Capacitor } from "@capacitor/core";
import { calendarPlatformSupported, requestCalendarAccess, hasCalendarAccess } from "./deviceCalendar";

export type PermState = "granted" | "denied" | "prompt" | "unavailable";
export type PermKey = "notifications" | "calendar" | "location";

const native = Capacitor?.isNativePlatform?.() ?? false;
type LocationPoint = { lat: number; lng: number };
type CachedLocation = { point: LocationPoint; ts: number };

const LOCATION_CACHE_KEY = "fasti:lastKnownLocation";
const DEFAULT_LOCATION_CACHE_MAX_AGE_MS = 10 * 60_000;

let lastKnownLocation: CachedLocation | null = readStoredLocation();

function mapState(s?: string): PermState {
  if (s === "granted") return "granted";
  if (s === "denied") return "denied";
  if (s === "prompt" || s === "prompt-with-rationale" || s === "default") return "prompt";
  return "prompt";
}

/** Guard against a plugin call that never resolves (some web envs hang on permission queries). */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((res) => setTimeout(() => res(fallback), ms))]);
}

// ── Notifications (reminders, daily check-in, summaries) ─────────────────────
export async function checkNotifications(): Promise<PermState> {
  if (!native) {
    if (typeof Notification === "undefined") return "unavailable";
    return mapState(Notification.permission);
  }
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    return mapState((await LocalNotifications.checkPermissions()).display);
  } catch {
    return "unavailable";
  }
}

export async function requestNotifications(): Promise<PermState> {
  if (!native) {
    if (typeof Notification === "undefined") return "unavailable";
    if (Notification.permission === "default") return mapState(await Notification.requestPermission());
    return mapState(Notification.permission);
  }
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    let p = await LocalNotifications.checkPermissions();
    if (p.display !== "granted") p = await LocalNotifications.requestPermissions();
    if (p.display === "granted" && Capacitor.getPlatform() === "android") {
      try {
        const exact = await LocalNotifications.checkExactNotificationSetting();
        if (exact.exact_alarm === "denied") await LocalNotifications.changeExactNotificationSetting();
      } catch {
        /* exact-alarm APIs unavailable on this build */
      }
    }
    return mapState(p.display);
  } catch {
    return "unavailable";
  }
}

// ── Device calendar (two-way sync) ───────────────────────────────────────────
export async function checkCalendar(): Promise<PermState> {
  if (!calendarPlatformSupported()) return "unavailable";
  return (await hasCalendarAccess()) ? "granted" : "prompt";
}

export async function requestCalendar(): Promise<PermState> {
  if (!calendarPlatformSupported()) return "unavailable";
  return (await requestCalendarAccess()) ? "granted" : "denied";
}

// ── Location ("use my location" for maps & commute) ──────────────────────────
async function geo() {
  try {
    // Capacitor plugin proxies expose a `then` trap on web; returning the proxy
    // directly from an async function makes Promise resolution call it.
    return { plugin: (await import("@capacitor/geolocation")).Geolocation };
  } catch {
    return null;
  }
}

export function locationSupported(): boolean {
  return native || (typeof navigator !== "undefined" && "geolocation" in navigator);
}

export async function checkLocation(): Promise<PermState> {
  if (!locationSupported()) return "unavailable";
  const g = (await geo())?.plugin;
  if (!native) return checkBrowserLocationPermission();
  if (!g) return "unavailable";
  try {
    const p = await withTimeout(g.checkPermissions(), 2500, null);
    return p ? mapState(p.location) : "prompt"; // timeout/web before first prompt → assume promptable
  } catch {
    return "prompt";
  }
}

export async function requestLocation(): Promise<PermState> {
  if (!locationSupported()) return "unavailable";
  const g = (await geo())?.plugin;
  if (native) {
    if (!g) return "unavailable";
    return requestNativeLocation(g);
  }
  // web: the only way to trigger the prompt is to actually read a position
  const pos = await getCurrentLocation({ highAccuracy: true, timeoutMs: 12000, maximumAgeMs: 60_000 });
  return pos ? "granted" : (await checkLocation()) === "denied" ? "denied" : "prompt";
}

export function getLastKnownLocation(maxAgeMs = DEFAULT_LOCATION_CACHE_MAX_AGE_MS): LocationPoint | null {
  const cached = latestCachedLocation();
  return cached && Date.now() - cached.ts <= maxAgeMs ? cached.point : null;
}

export async function getCurrentLocation(opts: {
  allowCached?: boolean;
  cacheMaxAgeMs?: number;
  highAccuracy?: boolean;
  timeoutMs?: number;
  maximumAgeMs?: number;
} = {}): Promise<LocationPoint | null> {
  const cached = opts.allowCached ? getLastKnownLocation(opts.cacheMaxAgeMs) : null;
  const primary = {
    enableHighAccuracy: opts.highAccuracy ?? true,
    timeout: opts.timeoutMs ?? 10000,
    maximumAge: opts.maximumAgeMs ?? 60_000,
  };
  const fallback = {
    enableHighAccuracy: false,
    timeout: Math.max(12000, primary.timeout),
    maximumAge: Math.max(5 * 60_000, primary.maximumAge),
  };
  const g = (await geo())?.plugin;

  if (native) {
    if (!g) return cached;
    try {
      const permission = await requestNativeLocation(g);
      if (permission === "denied") return null;
      if (permission !== "granted") return cached;
      const point = await readPluginPosition(g, primary) || await readPluginPosition(g, fallback);
      return point ? rememberLocation(point) : cached;
    } catch {
      return cached;
    }
  }

  const permission = await checkBrowserLocationPermission();
  if (permission === "denied") return null;

  const browserPoint = await readBrowserPosition(primary) || await readBrowserPosition(fallback);
  if (browserPoint) return rememberLocation(browserPoint);

  const pluginPoint = g ? await readPluginPosition(g, primary) || await readPluginPosition(g, fallback) : null;
  return pluginPoint ? rememberLocation(pluginPoint) : cached;
}

async function requestNativeLocation(g: any): Promise<PermState> {
  try {
    // Timeouts so a native call that never resolves can't spin the UI forever.
    let p: { location?: string } | null = await withTimeout(g.checkPermissions() as Promise<{ location?: string }>, 6000, null);
    if (!p || p.location !== "granted") {
      p = await withTimeout(g.requestPermissions() as Promise<{ location?: string }>, 30000, null);
    }
    return p ? mapState(p.location) : "prompt";
  } catch {
    return "denied";
  }
}

async function checkBrowserLocationPermission(): Promise<PermState> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return "unavailable";
  try {
    const permissions = navigator.permissions;
    if (!permissions?.query) return "prompt";
    const status = await withTimeout(permissions.query({ name: "geolocation" as PermissionName }), 2500, null);
    return status ? mapState(status.state) : "prompt";
  } catch {
    return "prompt";
  }
}

function readBrowserPosition(options: PositionOptions): Promise<LocationPoint | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(validPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude })),
      () => resolve(null),
      options,
    );
  });
}

async function readPluginPosition(g: any, options: PositionOptions): Promise<LocationPoint | null> {
  try {
    const pos = await g.getCurrentPosition(options);
    return validPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude });
  } catch {
    return null;
  }
}

function validPoint(point: LocationPoint): LocationPoint | null {
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 ? point : null;
}

function rememberLocation(point: LocationPoint): LocationPoint {
  const cached = { point, ts: Date.now() };
  lastKnownLocation = cached;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(LOCATION_CACHE_KEY, JSON.stringify(cached));
  } catch {
    /* private browsing or storage denial */
  }
  return point;
}

function latestCachedLocation(): CachedLocation | null {
  if (lastKnownLocation) return lastKnownLocation;
  lastKnownLocation = readStoredLocation();
  return lastKnownLocation;
}

function readStoredLocation(): CachedLocation | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LOCATION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedLocation;
    const point = validPoint(parsed?.point);
    return point && Number.isFinite(parsed.ts) ? { point, ts: parsed.ts } : null;
  } catch {
    return null;
  }
}

// ── Unified helpers for the permissions UI ───────────────────────────────────
export async function checkPermission(key: PermKey): Promise<PermState> {
  if (key === "notifications") return checkNotifications();
  if (key === "calendar") return checkCalendar();
  return checkLocation();
}

export async function requestPermission(key: PermKey): Promise<PermState> {
  if (key === "notifications") return requestNotifications();
  if (key === "calendar") return requestCalendar();
  return requestLocation();
}
