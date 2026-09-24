import { Capacitor } from "@capacitor/core";
import dayjs from "dayjs";
import { nearestIosCalendarColor, normalizeHexColor, type IosCalendarColor } from "./calendarColors";

const native = Capacitor?.isNativePlatform?.() ?? false;
const IOS_FASTI_CALENDAR_CACHE_KEY = "fasti-ios-color-calendar-ids-v1";
const IOS_FASTI_CALENDAR_PREFIX = "Fasti";
const FASTI_SHARED_CALENDAR_CACHE_KEY = "fasti-shared-calendar-id-v1";
const FASTI_SHARED_CALENDAR_TITLE = "Fasti Shared";
const iosCalendarInflight = new Map<string, Promise<string | null>>();
let sharedCalendarInflight: Promise<string | null> | null = null;

/** Resolve to `fallback` if a native call hasn't settled in `ms` — never hang the UI. */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<T>((res) => { timer = setTimeout(() => res(fallback), ms); })])
    .finally(() => clearTimeout(timer));
}

let _plugin: any = null;
let _loaded = false;
// IMPORTANT: never return the Capacitor plugin proxy directly from an async function.
// Capacitor's native proxy responds to property access for ANY name (including `then`),
// so JS's promise-resolution treats it as a thenable and calls `.then()` on it — which
// iOS rejects with: "CapacitorCalendar.then() is not implemented on ios". Wrapping the
// proxy in a plain object hides it from the await machinery.
async function plugin(): Promise<{ p: any } | null> {
  if (!native) return null;
  if (typeof Capacitor.isPluginAvailable === "function" && !Capacitor.isPluginAvailable("CapacitorCalendar")) return null;
  if (_loaded) return _plugin ? { p: _plugin } : null;
  try {
    // The dynamic import can hang on a misbehaving native bridge — never let it
    // block the sync forever. Only cache success so a transient stall can retry.
    const mod = await withTimeout<any>(import("@ebarooni/capacitor-calendar"), 8000, null);
    _plugin = (mod as any)?.CapacitorCalendar || null;
    if (_plugin) _loaded = true;
  } catch {
    _plugin = null;
  }
  return _plugin ? { p: _plugin } : null;
}

function isGranted(value: unknown): boolean {
  return value === "granted";
}

function resultState(result: any): unknown {
  return result?.result ?? result;
}

function scopeState(result: any, scope: "readCalendar" | "writeCalendar"): unknown {
  const state = resultState(result);
  if (state && typeof state === "object" && scope in (state as Record<string, unknown>)) {
    return (state as Record<string, unknown>)[scope];
  }
  return state;
}

function hasReadWrite(result: any): boolean {
  const state = resultState(result);
  if (isGranted(state)) return true;
  const read = scopeState(result, "readCalendar");
  const write = scopeState(result, "writeCalendar");
  return isGranted(read) && isGranted(write);
}

function readIosCalendarCache(): Record<string, string> {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed = JSON.parse(localStorage.getItem(IOS_FASTI_CALENDAR_CACHE_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

function writeIosCalendarCache(cache: Record<string, string>): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(IOS_FASTI_CALENDAR_CACHE_KEY, JSON.stringify(cache));
  } catch { /* cache is an optimization only */ }
}

function iosCalendarTitle(entry: IosCalendarColor): string {
  return `${IOS_FASTI_CALENDAR_PREFIX} ${entry.label}`;
}

async function ensureIosColorCalendar(c: any, requestedColor?: string): Promise<string | null> {
  if (Capacitor.getPlatform() !== "ios") return null;
  const target = nearestIosCalendarColor(requestedColor);
  if (!target) return null;
  const existingPromise = iosCalendarInflight.get(target.key);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    const title = iosCalendarTitle(target);
    const cache = readIosCalendarCache();
    const calendarsResult = await callCalendar<any>(c, "listCalendars", undefined, 8000, null);
    const calendars: any[] = Array.isArray(calendarsResult)
      ? calendarsResult
      : calendarsResult?.result ?? calendarsResult?.calendars ?? [];
    const usable = (calendar: any) => !!calendar?.id && calendar?.allowsContentModifications !== false && calendar?.isImmutable !== true;
    const cached = calendars.find((calendar) => usable(calendar) && calendar.id === cache[target.key]);
    const named = calendars.find((calendar) => usable(calendar) && calendar.title === title);
    const calendar = cached || named;
    if (calendar?.id) {
      cache[target.key] = String(calendar.id);
      writeIosCalendarCache(cache);
      if (normalizeHexColor(calendar.color) !== normalizeHexColor(target.color)) {
        await callCalendar<void>(c, "modifyCalendar", { id: String(calendar.id), title, color: target.color }, 8000);
      }
      return String(calendar.id);
    }

    const created = await callCalendar<any>(c, "createCalendar", { title, color: target.color }, 10000, null);
    const id = created?.id ?? created?.result?.id;
    if (!id) return null;
    cache[target.key] = String(id);
    writeIosCalendarCache(cache);
    return String(id);
  })().finally(() => {
    iosCalendarInflight.delete(target.key);
  });

  iosCalendarInflight.set(target.key, promise);
  return promise;
}

async function ensureFastiSharedCalendar(c: any, requestedColor?: string, selectedCalendarId?: string): Promise<string | null> {
  if (sharedCalendarInflight) return sharedCalendarInflight;
  sharedCalendarInflight = (async () => {
    const color = normalizeHexColor(requestedColor) || "#7657ff";
    const calendarsResult = await callCalendar<any>(c, "listCalendars", undefined, 8000, null);
    const calendars: any[] = Array.isArray(calendarsResult)
      ? calendarsResult
      : calendarsResult?.result ?? calendarsResult?.calendars ?? [];
    const usable = (calendar: any) => !!calendar?.id && calendar?.allowsContentModifications !== false && calendar?.isImmutable !== true;
    let cachedId = "";
    try { cachedId = localStorage.getItem(FASTI_SHARED_CALENDAR_CACHE_KEY) || ""; } catch { /* cache is optional */ }
    const selected = calendars.find((calendar) => usable(calendar) && selectedCalendarId && String(calendar.id) === selectedCalendarId);
    if (selected?.id) return String(selected.id);
    const existing = calendars.find((calendar) => usable(calendar) && calendar.id === cachedId)
      || calendars.find((calendar) => usable(calendar) && calendar.title === FASTI_SHARED_CALENDAR_TITLE);
    if (existing?.id) {
      const id = String(existing.id);
      try { localStorage.setItem(FASTI_SHARED_CALENDAR_CACHE_KEY, id); } catch { /* cache is optional */ }
      return id;
    }

    const writable = calendars.find(usable);
    const androidAccount = Capacitor.getPlatform() === "android" && writable
      ? {
          ...(writable.accountName ? { accountName: String(writable.accountName) } : {}),
          ...(writable.ownerAccount || writable.accountName ? { ownerAccount: String(writable.ownerAccount || writable.accountName) } : {}),
        }
      : {};
    const created = await callCalendar<any>(c, "createCalendar", {
      title: FASTI_SHARED_CALENDAR_TITLE,
      color,
      ...androidAccount,
    }, 10000, null);
    const id = created?.id ?? created?.result?.id;
    if (!id) return null;
    try { localStorage.setItem(FASTI_SHARED_CALENDAR_CACHE_KEY, String(id)); } catch { /* cache is optional */ }
    return String(id);
  })().finally(() => {
    sharedCalendarInflight = null;
  });
  return sharedCalendarInflight;
}

async function callCalendar<T>(c: any, name: string, args?: unknown, timeoutMs = 12000, fallback: T | null = null): Promise<T | null> {
  const fn = c?.[name];
  if (typeof fn !== "function") return fallback;
  try {
    const promise = args === undefined ? fn.call(c) : fn.call(c, args);
    return await withTimeout<any>(Promise.resolve(promise), timeoutMs, fallback);
  } catch {
    return fallback;
  }
}

export function calendarPlatformSupported(): boolean {
  return native;
}

/** The name users actually recognize for their OS calendar, by platform. Used in CTAs like
 *  "Sync with Apple Calendar" so the feature reads as familiar rather than abstract. */
export function deviceCalendarName(): string {
  const platform = Capacitor.getPlatform?.();
  if (platform === "ios") return "Apple Calendar";
  if (platform === "android") return "Google Calendar";
  return "my calendar";
}

export interface DeviceCalendar {
  id: string;
  title: string;
  color?: string;
  allowsContentModifications?: boolean;
  isImmutable?: boolean;
  accountName?: string;
  ownerAccount?: string;
}

/** Return writable calendars the user can choose as the destination for shared events. */
export async function listDeviceCalendars(): Promise<DeviceCalendar[] | null> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return null;
  const result = await callCalendar<any>(c, "listCalendars", undefined, 10000, null);
  if (result === null) return null;
  const calendars: any[] = Array.isArray(result) ? result : result?.result ?? result?.calendars ?? [];
  return calendars
    .filter((calendar) => calendar?.id && calendar?.title && calendar.allowsContentModifications !== false && calendar.isImmutable !== true)
    .map((calendar) => ({
      id: String(calendar.id),
      title: String(calendar.title),
      ...(normalizeHexColor(calendar.color) ? { color: normalizeHexColor(calendar.color)! } : {}),
      ...(typeof calendar.allowsContentModifications === "boolean" ? { allowsContentModifications: calendar.allowsContentModifications } : {}),
      ...(typeof calendar.isImmutable === "boolean" ? { isImmutable: calendar.isImmutable } : {}),
      ...(calendar.accountName ? { accountName: String(calendar.accountName) } : {}),
      ...(calendar.ownerAccount ? { ownerAccount: String(calendar.ownerAccount) } : {}),
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Request full calendar access. Returns true if granted. */
export async function requestCalendarAccess(): Promise<boolean> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return false;

  const isIOS = Capacitor.getPlatform() === "ios";

  // iOS: requestFullCalendarAccess maps to EventKit full access (read + write).
  const full = await callCalendar<any>(c, "requestFullCalendarAccess", undefined, 30000);
  if (hasReadWrite(full)) return true;

  if (isIOS) {
    // readCalendar scope on iOS also requests full access in this plugin.
    const read = await callCalendar<any>(c, "requestPermission", { scope: "readCalendar" }, 30000);
    if (isGranted(scopeState(read, "readCalendar")) || isGranted(resultState(read))) return true;
    return false;
  }

  const all = await callCalendar<any>(c, "requestAllPermissions", undefined, 30000);
  if (hasReadWrite(all)) return true;

  const read = await callCalendar<any>(c, "requestPermission", { scope: "readCalendar" }, 30000);
  const write = await callCalendar<any>(c, "requestPermission", { scope: "writeCalendar" }, 30000);
  return (isGranted(scopeState(read, "readCalendar")) || isGranted(resultState(read)))
    && (isGranted(scopeState(write, "writeCalendar")) || isGranted(resultState(write)));
}

export async function hasCalendarAccess(): Promise<boolean> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return false;
  const r = await callCalendar<any>(c, "checkAllPermissions", undefined, 6000);
  if (hasReadWrite(r)) return true;

  const read = await callCalendar<any>(c, "checkPermission", { scope: "readCalendar" }, 6000);
  const write = await callCalendar<any>(c, "checkPermission", { scope: "writeCalendar" }, 6000);
  const readOk = isGranted(scopeState(read, "readCalendar")) || isGranted(resultState(read));
  const writeOk = isGranted(scopeState(write, "writeCalendar")) || isGranted(resultState(write));
  return readOk && writeOk;
}

export interface DeviceEvent {
  nativeId: string;
  title: string;
  date: string; // YYYY-MM-DD
  start: string; // HH:mm
  end: string; // HH:mm
  endDate?: string; // Last covered date of a multi-day all-day occurrence (inclusive).
  location?: string;
  notes?: string;
  allDay?: boolean;
  isDetached?: boolean;
  modifiedAt?: number;
  color?: string;
  nativeColorSupported?: boolean;
  calendarId?: string;
}

/**
 * Read events from the OS calendar within a window.
 *
 * iOS/Android already expand a repeating series into one entry per occurrence in the range
 * (each shares the series' native id but has its own start). We return each occurrence as-is
 * and let the sync mirror it 1:1, keyed by `nativeId + date + start`. No recurrence inference,
 * no series grouping — that cleverness is exactly what made the old sync oscillate. A weekly
 * class simply shows as one event per week, which is precisely what the device calendar holds.
 */
export async function listDeviceEvents(fromMs: number, toMs: number): Promise<DeviceEvent[] | null> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return null;
  try {
    const res = await callCalendar<any>(c, "listEventsInRange", { from: fromMs, to: toMs }, 12000, null);
    if (res === null) return null;
    const arr: any[] = res?.result ?? res?.events ?? [];
    const out: DeviceEvent[] = [];
    for (const e of arr) {
      if (!e || !e.startDate || !e.endDate) continue;
      const id = String(e.id);
      const s = dayjs(e.startDate);
      const en = dayjs(e.endDate);
      const allDay = !!(e.isAllDay ?? e.allDay);
      const modifiedAt = Number(e.lastModifiedDate);
      const normalizedModifiedAt = Number.isFinite(modifiedAt) && modifiedAt > 0 ? modifiedAt : undefined;
      // iOS exposes the calendar's color, not a true per-event color. Avoid importing that
      // as if the user picked it for this event; Fasti's exact color is preserved in notes.
      const nativeColorSupported = Capacitor.getPlatform() !== "ios";
      const color = nativeColorSupported ? normalizeHexColor(e.color) : undefined;
      const calendarId = typeof e.calendarId === "string" ? e.calendarId : undefined;
      if (allDay) {
        // Keep a span as ONE native occurrence. Splitting it into per-day rows
        // reuses the native ID and can move the canonical anchor on every pull.
        // EventKit can return the last covered day's 23:59:59, while Android
        // returns exclusive next-day midnight. Include the last partial day.
        const endDay = en.startOf("day");
        const dayCount = Math.max(1, endDay.diff(s.startOf("day"), "day") + (en.valueOf() > endDay.valueOf() ? 1 : 0));
        out.push({
            nativeId: id,
            title: e.title || "Event",
            date: s.format("YYYY-MM-DD"),
            ...(dayCount > 1 ? { endDate: s.startOf("day").add(dayCount - 1, "day").format("YYYY-MM-DD") } : {}),
            start: "00:00",
            end: "23:59",
            location: e.location === null ? "" : typeof e.location === "string" ? e.location : undefined,
            notes: e.description === null ? "" : typeof e.description === "string" ? e.description : undefined,
            allDay: true,
            isDetached: !!e.isDetached,
            modifiedAt: normalizedModifiedAt,
            color,
            nativeColorSupported,
            calendarId,
        });
      } else {
        out.push({
          nativeId: id,
          title: e.title || "Event",
          date: s.format("YYYY-MM-DD"),
          start: s.format("HH:mm"),
          end: en.format("HH:mm"),
          location: e.location === null ? "" : typeof e.location === "string" ? e.location : undefined,
          notes: e.description === null ? "" : typeof e.description === "string" ? e.description : undefined,
          allDay: false,
          isDetached: !!e.isDetached,
          modifiedAt: normalizedModifiedAt,
          color,
          nativeColorSupported,
          calendarId,
        });
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Create an event in the OS calendar. Returns its native id (or null). */
export async function createDeviceEvent(e: { title: string; startMs: number; endMs: number; location?: string; notes?: string; allDay?: boolean; color?: string; calendarColor?: string; calendarKind?: "shared"; calendarId?: string }): Promise<string | null> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return null;
  // Android does not reliably inherit a calendar color when an event is created
  // with `auto`; always send a concrete fallback so it cannot render black.
  const color = normalizeHexColor(e.color) || normalizeHexColor(e.calendarColor) || "#7c5cff";
  const calendarId = e.calendarId || (e.calendarKind === "shared"
    ? await ensureFastiSharedCalendar(c, e.calendarColor || color, e.calendarId)
    : await ensureIosColorCalendar(c, e.calendarColor || color));
  const r = await callCalendar<any>(c, "createEvent", {
    title: e.title,
    calendarId: calendarId || undefined,
    startDate: e.startMs,
    // Core uses an exclusive end. This EventKit plugin normalizes the supplied
    // end's calendar day inclusively; midnight would add an unintended day.
    endDate: e.allDay && Capacitor.getPlatform() === "ios" ? e.endMs - 1000 : e.endMs,
    isAllDay: e.allDay,
    location: e.location || undefined,
    description: e.notes || undefined,
    color,
    commit: true,
  });
  const id = r?.id ?? r?.result?.id ?? r?.eventId ?? r?.result?.eventId;
  return id ? String(id) : null;
}

/** Persist pending calendar writes on iOS (EventKit batch commit). */
export async function commitCalendarChanges(): Promise<void> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c || Capacitor.getPlatform() !== "ios") return;
  await callCalendar<void>(c, "commit", undefined, 8000);
}

/** Update an existing OS calendar event. Returns false on unsupported/missing events or timeout. */
export async function modifyDeviceEvent(
  id: string,
  e: { title: string; startMs: number; endMs: number; location?: string; notes?: string; allDay?: boolean; color?: string; calendarColor?: string; calendarKind?: "shared"; calendarId?: string }
): Promise<boolean> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return false;
  // Keep updates consistent with creates, including legacy events whose color is `auto`.
  const color = normalizeHexColor(e.color) || normalizeHexColor(e.calendarColor) || "#7c5cff";
  const calendarId = e.calendarId || (e.calendarKind === "shared"
    ? await ensureFastiSharedCalendar(c, e.calendarColor || color, e.calendarId)
    : await ensureIosColorCalendar(c, e.calendarColor || color));
  const r = await callCalendar<void | null>(c, "modifyEvent", {
    id,
    title: e.title,
    calendarId: calendarId || undefined,
    startDate: e.startMs,
    endDate: e.allDay && Capacitor.getPlatform() === "ios" ? e.endMs - 1000 : e.endMs,
    isAllDay: e.allDay,
    // Undefined means "leave unchanged" to EventKit. An explicit empty string
    // must reach the bridge so clearing a field actually clears Calendar too.
    location: e.location,
    description: e.notes,
    color,
    clearColor: !color,
  });
  if (r === null) return false;
  if (Capacitor.getPlatform() === "ios") await commitCalendarChanges();
  return true;
}

/** Delete an OS calendar event by native id. */
export async function deleteDeviceEvent(id: string, span: "this" | "future" = "this"): Promise<boolean> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return false;
  const r = await callCalendar<void | null>(c, "deleteEvent", { id, span: span === "future" ? 1 : 0 });
  if (r === null) return false;
  if (Capacitor.getPlatform() === "ios") await commitCalendarChanges();
  return true;
}
