import { useEffect } from "react";
import { exportWidgetSnapshot, installWidgetSnapshotSubscriber } from "../lib/widgetBridge";

/** Keeps the data-layer snapshot fresh; native widget UI is intentionally out of scope. */
export default function WidgetController() {
  useEffect(() => installWidgetSnapshotSubscriber(), []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer == null) timer = setInterval(() => { void exportWidgetSnapshot(true); }, 15 * 60 * 1000);
    };
    const stop = () => {
      if (timer != null) { clearInterval(timer); timer = null; }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void exportWidgetSnapshot(true);
        start();
      } else stop();
    };
    void exportWidgetSnapshot(true);
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, []);

  return null;
}
