import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { useStore } from "../lib/store";
import { exportWidgetSnapshot } from "../lib/widgetBridge";

/**
 * Keeps the iOS home-screen widget's data in sync with the app.
 * - Re-exports a snapshot whenever the user's events change (debounced).
 * - Re-exports on foreground and on a slow timer, so the "next in N min" / insight line
 *   stay current even when nothing changed.
 * No-ops on web / Android (exportWidgetSnapshot guards on platform).
 */
export default function WidgetController() {
  const sig = useStore((s) =>
    s.events
      .map((e) => `${e.id}:${e.title}:${e.date}:${e.start}:${e.end}:${e.allDay ? 1 : 0}:${e.cancelled ? 1 : 0}:${(e.doneDates || []).length}:${(e.undoneDates || []).length}:${e.done ? 1 : 0}`)
      .join("|"),
  );
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Export on every meaningful event change (debounced).
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios") return;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => { exportWidgetSnapshot().catch(() => {}); }, 1200);
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, [sig]);

  // Foreground + periodic refresh so time-relative fields don't go stale. The periodic
  // timer only runs while the app is in the foreground — a background timer would wake the
  // webview every 15 min for nothing (the OS refreshes the widget on its own cadence).
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios") return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (timer == null) timer = setInterval(() => { exportWidgetSnapshot(true).catch(() => {}); }, 15 * 60 * 1000); };
    const stop = () => { if (timer != null) { clearInterval(timer); timer = null; } };
    exportWidgetSnapshot(true).catch(() => {});
    start();
    const onVis = () => {
      if (document.visibilityState === "visible") { exportWidgetSnapshot(true).catch(() => {}); start(); }
      else stop();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      stop();
    };
  }, []);

  return null;
}
