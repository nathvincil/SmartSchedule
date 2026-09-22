import { useEffect } from "react";
import { installWidgetSnapshotSubscriber, syncWidgetSnapshot } from "../lib/widgetBridge";

/** Keeps native widgets fresh and imports actions triggered outside the app. */
export default function WidgetController({ ready = true }: { ready?: boolean }) {
  useEffect(() => {
    if (!ready) return;
    return installWidgetSnapshotSubscriber();
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      // Up Next can change when the clock crosses an event boundary, even when
      // no store value changed. Keep the shared snapshot/live activity current
      // once a minute while the app is foregrounded; the native countdown still
      // renders independently after the app is backgrounded.
      if (timer == null) timer = setInterval(() => { void syncWidgetSnapshot(true); }, 60 * 1000);
    };
    const stop = () => {
      if (timer != null) { clearInterval(timer); timer = null; }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncWidgetSnapshot(true);
        start();
      } else stop();
    };
    void syncWidgetSnapshot(true);
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [ready]);

  return null;
}
