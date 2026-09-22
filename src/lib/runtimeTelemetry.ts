import { Capacitor } from "@capacitor/core";
import { trackAnalyticsEvent } from "./analytics";

/**
 * Lightweight Android runtime diagnostics.
 *
 * This intentionally samples only on the visible screen and then stops. It
 * gives us evidence for frame drops/long tasks on real devices without adding
 * the always-on polling that can itself contribute to heat and battery drain.
 */
const SURFACE_SAMPLE_MS = 1_200;
const SURFACE_COOLDOWN_MS = 5 * 60_000;
const STARTUP_SAMPLE_DELAY_MS = 300;
const LONG_TASK_REPORT_MS = 30_000;

let initialized = false;
let sampleInFlight = false;
let startupTimer: number | null = null;
let longTaskObserver: PerformanceObserver | null = null;
let longTaskCount = 0;
let longTaskDurationMs = 0;
let lastLongTaskReportAt = 0;
const lastSurfaceSampleAt = new Map<string, number>();

function isAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

function visible(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "visible";
}

function numberOrNull(value: number): number | null {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function reportLongTasks(force = false) {
  if (!longTaskCount) return;
  const now = Date.now();
  if (!force && now - lastLongTaskReportAt < LONG_TASK_REPORT_MS) return;
  trackAnalyticsEvent({
    name: "runtime_longtask_summary",
    category: "performance",
    feature: "runtime",
    screen: "android",
    meta: {
      longTaskCount,
      longTaskDurationMs: Math.round(longTaskDurationMs),
      reportWindowMs: lastLongTaskReportAt ? now - lastLongTaskReportAt : 0,
    },
  });
  longTaskCount = 0;
  longTaskDurationMs = 0;
  lastLongTaskReportAt = now;
}

function sampleVisibleFrames(surface: string) {
  if (!isAndroid() || !visible() || sampleInFlight || typeof window === "undefined") return;
  const key = surface.trim().slice(0, 40) || "unknown";
  const now = Date.now();
  const previous = lastSurfaceSampleAt.get(key) || 0;
  if (now - previous < SURFACE_COOLDOWN_MS) return;
  lastSurfaceSampleAt.set(key, now);
  sampleInFlight = true;

  const startedAt = performance.now();
  let lastFrameAt = startedAt;
  let frames = 0;
  let droppedFrames = 0;
  const gaps: number[] = [];
  let frame = 0;
  const finish = () => {
    if (frame) window.cancelAnimationFrame(frame);
    sampleInFlight = false;
    if (!frames) return;
    const sortedGaps = gaps.slice().sort((a, b) => a - b);
    const p95Index = Math.min(sortedGaps.length - 1, Math.floor(sortedGaps.length * 0.95));
    trackAnalyticsEvent({
      name: "runtime_frame_sample",
      category: "performance",
      feature: "runtime",
      screen: key,
      meta: {
        surface: key,
        sampleMs: Math.round(performance.now() - startedAt),
        frames,
        droppedFrames,
        p95FrameGapMs: numberOrNull(sortedGaps[p95Index] || 0),
        maxFrameGapMs: numberOrNull(Math.max(...gaps)),
      },
    });
  };
  const tick = (time: number) => {
    if (!visible() || time - startedAt >= SURFACE_SAMPLE_MS) {
      finish();
      return;
    }
    const gap = time - lastFrameAt;
    if (frames > 0) {
      gaps.push(gap);
      if (gap > 34) droppedFrames += Math.max(1, Math.round(gap / 16.7) - 1);
    }
    frames += 1;
    lastFrameAt = time;
    frame = window.requestAnimationFrame(tick);
  };
  frame = window.requestAnimationFrame(tick);
}

export function recordRuntimeSurface(surface: string) {
  sampleVisibleFrames(surface);
}

export function initRuntimeTelemetry() {
  if (initialized || !isAndroid() || typeof window === "undefined" || typeof document === "undefined") return;
  initialized = true;
  trackAnalyticsEvent({
    name: "runtime_startup",
    category: "performance",
    feature: "runtime",
    screen: "android",
    meta: {
      startupMs: Math.round(performance.now()),
      hardwareConcurrency: navigator.hardwareConcurrency || 0,
      deviceMemoryGb: "deviceMemory" in navigator ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0) : 0,
    },
  });

  if ("PerformanceObserver" in window) {
    try {
      longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTaskCount += 1;
          longTaskDurationMs += entry.duration;
        }
        reportLongTasks();
      });
      longTaskObserver.observe({ entryTypes: ["longtask"] });
    } catch {
      longTaskObserver = null;
    }
  }

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      if (startupTimer !== null) window.clearTimeout(startupTimer);
      startupTimer = null;
      reportLongTasks(true);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", () => {
    reportLongTasks(true);
    longTaskObserver?.disconnect();
    longTaskObserver = null;
  }, { once: true });
  startupTimer = window.setTimeout(() => {
    startupTimer = null;
    recordRuntimeSurface("startup");
  }, STARTUP_SAMPLE_DELAY_MS);
}
