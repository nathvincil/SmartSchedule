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
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncWidgetSnapshot(true);
      }
    };
    void syncWidgetSnapshot(true);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [ready]);

  return null;
}
