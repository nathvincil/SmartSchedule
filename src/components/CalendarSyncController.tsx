import { useEffect, useRef } from "react";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { runCalendarSync } from "../lib/calendarSync";
import { calendarPlatformSupported } from "../lib/deviceCalendar";
import { syncLog } from "../lib/syncDebug";

const USER_SYNC_QUIET_MS = 6500;
const FOREGROUND_SYNC_QUIET_MS = 6500;

/**
 * Automated two-way calendar sync.
 * - Quiet sync on mount and whenever the app returns to the foreground
 *   (visibilitychange fires when the native webview resumes).
 * - Debounced push when in-app events change, so imports / deletes / conflict
 *   repairs can settle before the OS calendar sees one final state.
 * No-ops on web and when sync is disabled (guarded inside runCalendarSync).
 */
export default function CalendarSyncController() {
  const enabled = useStore((s) => s.calendarSync.enabled);
  const auto = useStore((s) => s.calendarSync.auto);
  const entitled = useStore((s) => TIERS[s.tier].limits.calendarSync);
  // CRITICAL: trigger auto-sync from the user's app-owned events, not the raw event array.
  // A sync mutates `events` (pulls in device-origin events, sets extId / deviceSyncIds /
  // deviceDirty, dedupes). This signature ignores normal device-origin mirrors but keeps the
  // small native-link fields that prove there is pending calendar work. At worst, sync cleanup
  // causes one quiet no-op pass; it cannot loop on hidden device mirrors.
  const userEventsSig = useStore((s) =>
    s.events
      .filter((e) => e.origin !== "device" || e.deviceDeletePending)
      .map((e) => e.deviceDeletePending
        ? `delete:${e.id}:${e.extId || ""}:${Object.values(e.deviceSyncIds || {}).join(",")}`
        : [
          e.id,
          e.title,
          e.date,
          e.start,
          e.end,
          e.allDay ? 1 : 0,
          e.reminder ? 1 : 0,
          e.cancelled ? 1 : 0,
          e.recurrence || "none",
          e.recurrenceEnd || "",
          e.recurrenceStepDays || "",
          (e.exDates || []).join(","),
          e.location || "",
          e.notes || "",
          e.priority || "",
          (e.tags || []).join(","),
          e.deviceDirty ? 1 : 0,
          e.extId || "",
          Object.values(e.deviceSyncIds || {}).join(","),
        ].join(":"))
      .join("|"),
  );
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const foregroundDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sigSeen = useRef<string | null>(null);
  const active = enabled && auto && entitled; // downgrading (entitled=false) stops sync

  // foreground / mount sync
  useEffect(() => {
    if (!active) return;
    let removeAppListener: (() => void) | null = null;
    let disposed = false;
    const scheduleForegroundSync = () => {
      if (foregroundDebounce.current) clearTimeout(foregroundDebounce.current);
      foregroundDebounce.current = setTimeout(() => {
        foregroundDebounce.current = null;
        runCalendarSync().catch(() => {});
      }, FOREGROUND_SYNC_QUIET_MS);
    };
    scheduleForegroundSync();
    const onVis = () => {
      if (document.visibilityState === "visible") scheduleForegroundSync();
    };
    document.addEventListener("visibilitychange", onVis);
    if (calendarPlatformSupported()) {
      import("@capacitor/app")
        .then(async ({ App }) => {
          const sub = await App.addListener("appStateChange", ({ isActive }) => {
            if (isActive) scheduleForegroundSync();
          });
          if (disposed) sub.remove();
          else removeAppListener = () => sub.remove();
        })
        .catch(() => {});
    }
    return () => {
      disposed = true;
      if (foregroundDebounce.current) {
        clearTimeout(foregroundDebounce.current);
        foregroundDebounce.current = null;
      }
      document.removeEventListener("visibilitychange", onVis);
      removeAppListener?.();
    };
  }, [active]);

  // debounced sync when the user's own events change (pushes new in-app events)
  useEffect(() => {
    if (!active) return;
    // Skip the first observation — the mount effect already syncs; only react to real changes.
    if (sigSeen.current === null) { sigSeen.current = userEventsSig; return; }
    if (sigSeen.current === userEventsSig) return;
    sigSeen.current = userEventsSig;
    syncLog("ctl.userEventsChanged");
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      debounce.current = null;
      // force: a genuine user edit should push after the quiet window, bypassing only the
      // foreground cooldown. Safe because this signature ignores sync's own writes and hidden
      // tombstones, so Calendar cleanup cannot self-retrigger into a loop.
      runCalendarSync({ force: true, reason: "user-edit" }).catch(() => {});
    }, USER_SYNC_QUIET_MS);
    return () => {
      if (debounce.current) {
        clearTimeout(debounce.current);
        debounce.current = null;
      }
    };
  }, [userEventsSig, active]);

  return null;
}
