import dayjs from "dayjs";
import { useStore } from "./store";
import { TIERS } from "./tiers";
import { inferCategory } from "./links";
import { expandEvents } from "./date";
import {
  calendarPlatformSupported,
  hasCalendarAccess,
  requestCalendarAccess,
  listDeviceEvents,
  createDeviceEvent,
  modifyDeviceEvent,
  deleteDeviceEvent,
  commitCalendarChanges,
} from "./deviceCalendar";
import type { SchedEvent } from "./types";

const PULL_BACK_DAYS = 7;
const PULL_FWD_DAYS = 45;
const MAX_PUSH_PER_RUN = 40;
// Hard wall-clock budget for a single run, so the UI spinner can never hang for
// minutes if the OS calendar is slow to write events one by one.
const RUN_BUDGET_MS = 20000;

let _running = false;
let _runStartedAt = 0;

function syncKey(nativeId: string, e: Pick<DeviceEventLike, "date" | "start">): string {
  return `${nativeId}:${e.date}T${e.start}`;
}

function nativeIdFromSyncKey(key?: string): string | null {
  if (!key) return null;
  const idx = key.indexOf(":");
  return idx > 0 ? key.slice(0, idx) : null;
}

type DeviceEventLike = {
  nativeId: string;
  title: string;
  date: string;
  start: string;
  end: string;
  location?: string;
  notes?: string;
};

function timeBounds(e: Pick<SchedEvent, "date" | "start" | "end">): { startMs: number; endMs: number } {
  const startMs = dayjs(`${e.date}T${e.start || "00:00"}`).valueOf();
  let endMs = dayjs(`${e.date}T${e.end || e.start || "00:00"}`).valueOf();
  if (!(endMs > startMs)) endMs = startMs + 60 * 60 * 1000;
  return { startMs, endMs };
}

/**
 * Two-way sync between the app and the OS calendar.
 * PULL: device events in the window → app (deduped by a stable native key).
 * PUSH: in-app active events that were never synced → device. Recurring app
 * events are expanded into concrete occurrences inside the sync window.
 * Returns counts, or null if sync isn't enabled / available / permitted.
 */
export async function runCalendarSync(opts?: { force?: boolean }): Promise<{ pulled: number; pushed: number } | null> {
  // Guard against a stuck run wedging the flag forever (belt & suspenders — the
  // finally below clears it, but a stale flag must never block a manual sync).
  if (_running && Date.now() - _runStartedAt < RUN_BUDGET_MS + 10000) return null;
  const st = useStore.getState();
  if (!opts?.force && !st.calendarSync.enabled) return null;
  if (!TIERS[st.tier].limits.calendarSync) return null; // entitlement revoked → no sync
  if (!calendarPlatformSupported()) return null;

  _running = true;
  _runStartedAt = Date.now();
  const deadline = _runStartedAt + RUN_BUDGET_MS;
  try {
    const ok = (await hasCalendarAccess()) || (await requestCalendarAccess());
    if (!ok) return null;

    const now = dayjs();
    const fromMs = now.subtract(PULL_BACK_DAYS, "day").startOf("day").valueOf();
    const toMs = now.add(PULL_FWD_DAYS, "day").endOf("day").valueOf();

    // ── PULL: device → app
    const deviceEvents = await listDeviceEvents(fromMs, toMs);
    const eventsBeforePull = useStore.getState().events;
    const knownExt = new Set(
      eventsBeforePull.flatMap((e) => [e.extId, ...Object.values(e.deviceSyncIds || {})]).filter(Boolean) as string[]
    );
    const byNativeId = new Map<string, SchedEvent>();
    for (const e of eventsBeforePull) {
      for (const key of [e.extId, ...Object.values(e.deviceSyncIds || {})]) {
        const nativeId = nativeIdFromSyncKey(key);
        if (nativeId && !byNativeId.has(nativeId)) byNativeId.set(nativeId, e);
      }
    }
    const toAdd: Omit<SchedEvent, "id">[] = [];
    for (const d of deviceEvents) {
      const key = syncKey(d.nativeId, d);
      const existing = byNativeId.get(d.nativeId);
      if (existing) {
        knownExt.add(key);
        const linkedToDevice = !!existing.extId || Object.keys(existing.deviceSyncIds || {}).length > 0;
        // Pull device edits for imported events and for anything we've already
        // pushed out, unless the app has pending local edits to push first.
        const pullFromDevice = !existing.deviceDirty && (existing.importLabel === "Device calendar" || linkedToDevice);
        if (pullFromDevice) {
          useStore.getState().updateEvent(existing.id, {
            title: d.title,
            category: inferCategory(d.title) ?? existing.category,
            date: d.date,
            start: d.start,
            end: d.end,
            location: d.location || "",
            notes: d.notes || "",
            extId: key,
            deviceDirty: false,
          });
        }
        continue;
      }
      if (knownExt.has(key)) continue;
      knownExt.add(key);
      toAdd.push({
        title: d.title,
        category: inferCategory(d.title) ?? "personal",
        date: d.date,
        start: d.start,
        end: d.end,
        allDay: d.allDay,
        location: d.location || "",
        notes: d.notes || "",
        recurrence: "none",
        extId: key,
        importLabel: "Device calendar",
      });
    }
    if (toAdd.length) useStore.getState().addEvents(toAdd);

    // ── PUSH: app → device
    let pushed = 0;
    const appEvents = useStore.getState().events;

    // DELETE: cancelled in-app events that were linked to the device calendar.
    for (const e of appEvents) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (!e.cancelled) continue;
      const nativeId = nativeIdFromSyncKey(e.extId);
      if (nativeId && await deleteDeviceEvent(nativeId)) {
        useStore.getState().updateEvent(e.id, { extId: undefined, deviceSyncIds: {}, deviceDirty: false });
        pushed++;
      }
    }

    const activeEvents = appEvents.filter((e) => !e.cancelled);

    // UPDATE: in-app events already linked to device calendar should keep their
    // native event in step instead of being skipped forever after first export.
    for (const e of activeEvents) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      if (e.importLabel === "Device calendar" && !e.deviceDirty) continue;
      if (e.recurrence && e.recurrence !== "none") {
        const occurrences = expandEvents([e], dayjs(fromMs), dayjs(toMs));
        let modified = false;
        for (const occurrence of occurrences) {
          if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
          const nativeId = nativeIdFromSyncKey(e.deviceSyncIds?.[occurrence.date]);
          if (!nativeId) continue;
          const { startMs, endMs } = timeBounds(occurrence);
          if (await modifyDeviceEvent(nativeId, {
            title: occurrence.title,
            startMs,
            endMs,
            location: occurrence.location,
            notes: occurrence.notes,
          })) {
            modified = true;
            pushed++;
          }
        }
        if (modified) useStore.getState().updateEvent(e.id, { deviceDirty: false });
        continue;
      }
      const nativeId = nativeIdFromSyncKey(e.extId);
      if (!nativeId) continue;
      const { startMs, endMs } = timeBounds(e);
      if (await modifyDeviceEvent(nativeId, {
        title: e.title,
        startMs,
        endMs,
        location: e.location,
        notes: e.notes,
      })) {
        useStore.getState().updateEvent(e.id, { deviceDirty: false });
        pushed++;
      }
    }

    const pushable = activeEvents
      .flatMap((e) => {
        if (!e.recurrence || e.recurrence === "none") return !e.extId ? [{ base: e, occurrence: e }] : [];
        return expandEvents([e], dayjs(fromMs), dayjs(toMs))
          .filter((occurrence) => !e.deviceSyncIds?.[occurrence.date])
          .map((occurrence) => ({ base: e, occurrence }));
      })
      .slice(0, MAX_PUSH_PER_RUN);
    for (const { base, occurrence } of pushable) {
      if (pushed >= MAX_PUSH_PER_RUN || Date.now() > deadline) break;
      const { startMs, endMs } = timeBounds(occurrence);
      const nativeId = await createDeviceEvent({
        title: occurrence.title,
        startMs,
        endMs,
        allDay: occurrence.allDay,
        location: occurrence.location,
        notes: occurrence.notes,
      });
      if (nativeId) {
        // store the SAME key format a pull would produce, so re-pull dedups it
        const key = syncKey(nativeId, occurrence);
        if (base.recurrence && base.recurrence !== "none") {
          useStore.getState().updateEvent(base.id, {
            deviceSyncIds: { ...(base.deviceSyncIds || {}), [occurrence.date]: key },
            deviceDirty: false,
          });
          base.deviceSyncIds = { ...(base.deviceSyncIds || {}), [occurrence.date]: key };
        } else {
          useStore.getState().updateEvent(base.id, { extId: key, deviceDirty: false });
        }
        pushed++;
      }
    }

    await commitCalendarChanges();
    useStore.getState().setCalendarSync({ lastSync: Date.now() });
    return { pulled: toAdd.length, pushed };
  } finally {
    _running = false;
  }
}
