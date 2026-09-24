import { trackAnalyticsEvent } from "./analytics";

export type CalendarSyncSource = "settings" | "event_calendar_sync" | "onboarding" | "permission_prompt" | "background";
export type CalendarSyncScope = "full" | "single_event" | "chooser" | "feature_entry";

export function trackCalendarSyncEvent(
  name: string,
  source: CalendarSyncSource,
  meta: Record<string, string | number | boolean> = {},
): void {
  if (typeof window === "undefined") return;
  trackAnalyticsEvent({
    name,
    category: "growth",
    feature: "calendar",
    screen: source,
    meta: { source, ...meta },
  });
}
