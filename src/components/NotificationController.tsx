import { useCallback, useEffect, useRef } from "react";
import { useStore, selectCombinedOwnEvents } from "../lib/store";
import { syncNotifications } from "../lib/notify";
import { checkLocation, getCurrentLocation } from "../lib/permissions";
import { TIERS } from "../lib/tiers";
import { trackAnalyticsEvent } from "../lib/analytics";

/** Keeps device-scheduled notifications in sync with events + prefs (debounced). */
export default function NotificationController() {
  const events = useStore(selectCombinedOwnEvents);
  const goals = useStore((s) => s.goals);
  const prefs = useStore((s) => s.notifPrefs);
  const language = useStore((s) => s.language);
  const userProfile = useStore((s) => s.userProfile);
  const courses = useStore((s) => s.courses);
  const courseSources = useStore((s) => s.courseSources);
  const courseImports = useStore((s) => s.courseImports);
  const tier = useStore((s) => s.tier);
  const markRetentionAction = useStore((s) => s.markRetentionAction);
  const setRetentionLaunchAction = useStore((s) => s.setRetentionLaunchAction);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncInFlight = useRef<Promise<void> | null>(null);
  const syncPending = useRef(false);

  useEffect(() => {
    let removed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    (async () => {
      try {
        const { LocalNotifications } = await import("@capacitor/local-notifications");
        handle = await LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
          const notification = action.notification as any;
          const extra = notification?.extra || notification?.data?.extra || notification?.data || {};
          // Night-before reminder → jump Home to that day so the user lands on what they might forget.
          if (extra?.kind === "preday" && typeof extra.date === "string") {
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-open-day", { detail: { date: extra.date } }));
            return;
          }
          if (extra?.kind === "weeklyRitual") {
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-open-weekly-review"));
            return;
          }
          if (extra?.kind === "checkin") {
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-open-checkin"));
            return;
          }
          if (extra?.kind === "sharing:flashcards" && typeof extra.courseId === "string") {
            trackAnalyticsEvent({ name: "study_flashcards_notification_opened", category: "notification", feature: "study_companion", screen: "notification", target: "flashcards" });
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-open-course-flashcards", { detail: { courseId: extra.courseId } }));
            return;
          }
          if (extra?.kind === "course-materials" && typeof extra.courseId === "string") {
            trackAnalyticsEvent({ name: "study_materials_notification_opened", category: "notification", feature: "study_companion", screen: "notification", target: "course_materials" });
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-course-materials-notification-opened", { detail: { courseId: extra.courseId } }));
            return;
          }
          // A tapped sharing notification (new message/proposal) opens the People hub.
          if (typeof extra?.kind === "string" && extra.kind.startsWith("sharing:")) {
            useStore.getState().touchRetentionDay();
            window.dispatchEvent(new CustomEvent("fasti-open-people", {
              detail: typeof extra.chatId === "string" && extra.chatId ? { chatId: extra.chatId } : undefined,
            }));
            return;
          }
          if (extra?.kind !== "retention") return;
          useStore.getState().touchRetentionDay();
          if (action.actionId === "done" && typeof extra.actionId === "string") {
            markRetentionAction(extra.actionId);
            return;
          }
          if (action.actionId === "snooze") {
            const actionTypeId = typeof notification.actionTypeId === "string"
              ? notification.actionTypeId
              : extra?.intent === "studyBlock" || extra?.intent === "commuteBuffer"
                ? "fasti-retention-apply"
                : "fasti-retention";
            LocalNotifications.schedule({
              notifications: [{
                id: Math.floor(Date.now() % 2_000_000_000),
                title: notification.title || "Fasti",
                body: notification.body || "Your next action is ready.",
                schedule: { at: new Date(Date.now() + 90 * 60 * 1000) },
                actionTypeId,
                extra: { ...extra, fastiSnoozed: true },
              }],
            }).catch(() => {});
            return;
          }
          if (action.actionId === "apply" && extra?.target?.event) {
            const state = useStore.getState();
            const limits = TIERS[state.tier].limits;
            if (limits.activeEvents < 0 || state.events.length < limits.activeEvents) {
              state.addEvent(extra.target.event);
              if (typeof extra.actionId === "string") markRetentionAction(extra.actionId);
            } else if (typeof extra.actionId === "string") {
              setRetentionLaunchAction(extra.actionId);
              window.dispatchEvent(new CustomEvent("fasti-retention-action", { detail: extra }));
            }
            return;
          }
          if (typeof extra.actionId === "string") setRetentionLaunchAction(extra.actionId);
          window.dispatchEvent(new CustomEvent("fasti-retention-action", { detail: extra }));
        });
        if (removed && handle) await handle.remove();
      } catch {
        /* local notifications unavailable */
      }
    })();
    return () => {
      removed = true;
      handle?.remove().catch(() => {});
    };
  }, [markRetentionAction, setRetentionLaunchAction]);

  const syncNow = useCallback(async () => {
    if (syncInFlight.current) {
      syncPending.current = true;
      return syncInFlight.current;
    }
    const run = (async () => {
      do {
        syncPending.current = false;
        const st = useStore.getState();
        const combinedEvents = selectCombinedOwnEvents(st);
        const enableCommuteAlerts = TIERS[st.tier].limits.travelWarnings;
        let currentOrigin: string | null = null;
        if (enableCommuteAlerts && st.notifPrefs.enabled && st.notifPrefs.eventReminders && (await checkLocation()) === "granted") {
          const pos = await getCurrentLocation();
          if (pos) currentOrigin = `${pos.lat},${pos.lng}`;
        }
        await syncNotifications(combinedEvents, st.goals, st.notifPrefs, st.language, {
          enableCommuteAlerts,
          enableWeatherAlerts: true,
          currentOrigin,
          userProfile: st.userProfile,
          trial: null,
          rotationCycles: st.rotationCycles,
          breaks: st.breaks,
          courses: st.courses,
          courseSources: st.courseSources,
          courseImports: st.courseImports,
        });
      } while (syncPending.current);
    })().catch(() => {});
    syncInFlight.current = run;
    try {
      await run;
    } finally {
      if (syncInFlight.current === run) syncInFlight.current = null;
    }
  }, []);

  // Keep a stable handle to the latest syncNow so the lifecycle listeners below can be
  // subscribed ONCE — otherwise they tore down and re-subscribed (and re-ran scheduling +
  // geolocation) on every events change, amplifying any churn into a storm.
  const syncNowRef = useRef(syncNow);
  syncNowRef.current = syncNow;

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void syncNow(); }, 800);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [events, goals, prefs, language, tier, userProfile, courses, courseSources, courseImports, syncNow]);

  useEffect(() => {
    const run = () => { void syncNowRef.current(); };
    document.addEventListener("visibilitychange", run);
    let removed = false;
    let handles: Array<{ remove: () => Promise<void> }> = [];
    (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const appState = await App.addListener("appStateChange", run);
        const pause = await App.addListener("pause", run);
        const resume = await App.addListener("resume", run);
        handles = [appState, pause, resume];
        if (removed) handles.forEach((h) => h.remove().catch(() => {}));
      } catch {
        /* app lifecycle unavailable on plain web */
      }
    })();
    return () => {
      removed = true;
      document.removeEventListener("visibilitychange", run);
      handles.forEach((h) => h.remove().catch(() => {}));
    };
  }, []);

  return null;
}
