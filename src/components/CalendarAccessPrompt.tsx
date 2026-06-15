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
    asked.current = true;
    let cancelled = false;
    (async () => {
      const ok = await hasCalendarAccess();
      if (cancelled || ok) return;
      const granted = await requestCalendarAccess();
      if (!cancelled && granted) runCalendarSync({ force: true, reason: "permission" }).catch(() => {});
    })();
    return () => { cancelled = true; };
  }, [enabled, entitled]);

  return null;
}
