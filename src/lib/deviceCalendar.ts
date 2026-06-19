import { Capacitor } from "@capacitor/core";
import dayjs from "dayjs";

const native = Capacitor?.isNativePlatform?.() ?? false;

/** Resolve to `fallback` if a native call hasn't settled in `ms` — never hang the UI. */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((res) => setTimeout(() => res(fallback), ms))]);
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
  location?: string;
  notes?: string;
  allDay?: boolean;
  isDetached?: boolean;
  modifiedAt?: number;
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
      if (allDay) {
        // A multi-day all-day span becomes one per-day occurrence so each day mirrors cleanly.
        const dayCount = Math.max(1, en.startOf("day").diff(s.startOf("day"), "day"));
        for (let i = 0; i < dayCount; i++) {
          out.push({
            nativeId: id,
            title: e.title || "Event",
            date: s.add(i, "day").format("YYYY-MM-DD"),
            start: "00:00",
            end: "23:59",
            location: e.location || undefined,
            notes: e.description || undefined,
            allDay: true,
            isDetached: !!e.isDetached,
            modifiedAt: normalizedModifiedAt,
          });
        }
      } else {
        out.push({
          nativeId: id,
          title: e.title || "Event",
          date: s.format("YYYY-MM-DD"),
          start: s.format("HH:mm"),
          end: en.format("HH:mm"),
          location: e.location || undefined,
          notes: e.description || undefined,
          allDay: false,
          isDetached: !!e.isDetached,
          modifiedAt: normalizedModifiedAt,
        });
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Create an event in the OS calendar. Returns its native id (or null). */
export async function createDeviceEvent(e: { title: string; startMs: number; endMs: number; location?: string; notes?: string; allDay?: boolean }): Promise<string | null> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return null;
  const r = await callCalendar<any>(c, "createEvent", {
    title: e.title,
    startDate: e.startMs,
    endDate: e.endMs,
    isAllDay: e.allDay,
    location: e.location || undefined,
    description: e.notes || undefined,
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
  e: { title: string; startMs: number; endMs: number; location?: string; notes?: string; allDay?: boolean }
): Promise<boolean> {
  const wrapped = await plugin();
  const c = wrapped?.p;
  if (!c) return false;
  const r = await callCalendar<void | null>(c, "modifyEvent", {
    id,
    title: e.title,
    startDate: e.startMs,
    endDate: e.endMs,
    isAllDay: e.allDay,
    location: e.location || undefined,
    description: e.notes || undefined,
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
