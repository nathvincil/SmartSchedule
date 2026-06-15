import { useEffect, useRef } from "react";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { calendarPlatformSupported, hasCalendarAccess, requestCalendarAccess } from "../lib/deviceCalendar";
import { runCalendarSync } from "../lib/calendarSync";

/**
 * Proactively requests OS calendar permission when two-way sync is enabled
 * but access hasn't been granted yet (common on iOS where nothing prompts until asked).
 */
export default function CalendarAccessPrompt() {
  const enabled = useStore((s) => s.calendarSync.enabled);
  const tier = useStore((s) => s.tier);
  const entitled = TIERS[tier].limits.calendarSync;
  const asked = useRef(false);

  useEffect(() => {
    if (!calendarPlatformSupported() || !enabled || !entitled || asked.current) return;
    let cancelled = false;
    (async () => {
      const ok = await hasCalendarAccess();
      if (cancelled || ok) return;
      asked.current = true;
      const granted = await requestCalendarAccess();
      if (!cancelled && granted) runCalendarSync({ force: true }).catch(() => {});
    })();
    return () => { cancelled = true; };
  }, [enabled, entitled]);

  // Proactively prompt once on first native launch (iOS especially) so users aren't
  // surprised later when they enable two-way sync.
  useEffect(() => {
    if (!calendarPlatformSupported() || !entitled || asked.current) return;
    const key = "ss-calendar-prompted";
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      return;
    }
    let cancelled = false;
    (async () => {
      const ok = await hasCalendarAccess();
      if (cancelled || ok) return;
      asked.current = true;
      try { localStorage.setItem(key, "1"); } catch { /* noop */ }
      const granted = await requestCalendarAccess();
      if (!cancelled && granted && enabled) runCalendarSync({ force: true }).catch(() => {});
    })();
    return () => { cancelled = true; };
  }, [enabled, entitled]);

  return null;
}
