import { useEffect, useRef } from "react";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { runCalendarSync } from "../lib/calendarSync";
import { calendarPlatformSupported } from "../lib/deviceCalendar";

/**
 * Automated two-way calendar sync.
 * - Full sync on mount and whenever the app returns to the foreground
 *   (visibilitychange fires when the native webview resumes).
 * - Debounced push when in-app events change, so newly created events
 *   reach the OS calendar without waiting for the next foreground.
 * No-ops on web and when sync is disabled (guarded inside runCalendarSync).
 */
export default function CalendarSyncController() {
  const enabled = useStore((s) => s.calendarSync.enabled);
  const auto = useStore((s) => s.calendarSync.auto);
  const entitled = useStore((s) => TIERS[s.tier].limits.calendarSync);
  const events = useStore((s) => s.events);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const active = enabled && auto && entitled; // downgrading (entitled=false) stops sync

  // foreground / mount sync
  useEffect(() => {
    if (!active) return;
    let removeAppListener: (() => void) | null = null;
    let disposed = false;
    runCalendarSync().catch(() => {});
    const onVis = () => {
      if (document.visibilityState === "visible") runCalendarSync().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVis);
    if (calendarPlatformSupported()) {
      import("@capacitor/app")
        .then(async ({ App }) => {
          const sub = await App.addListener("appStateChange", ({ isActive }) => {
            if (isActive) runCalendarSync().catch(() => {});
          });
          if (disposed) sub.remove();
          else removeAppListener = () => sub.remove();
        })
        .catch(() => {});
    }
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVis);
      removeAppListener?.();
    };
  }, [active]);

  // debounced sync when events change (pushes new in-app events)
  useEffect(() => {
    if (!active) return;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      runCalendarSync().catch(() => {});
    }, 2500);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, [events, active]);

  return null;
}
