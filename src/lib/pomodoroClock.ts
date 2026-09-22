import { useSyncExternalStore } from "react";

type Listener = () => void;

const listeners = new Set<Listener>();
let now = Date.now();
let interval: number | null = null;

function notify() {
  now = Date.now();
  listeners.forEach((listener) => listener());
}

function start() {
  if (interval !== null || typeof window === "undefined" || document.visibilityState === "hidden") return;
  interval = window.setInterval(notify, 1000);
}

function stop() {
  if (interval === null || typeof window === "undefined") return;
  window.clearInterval(interval);
  interval = null;
}

function handleVisibilityChange() {
  if (document.visibilityState === "hidden") {
    stop();
    return;
  }
  notify();
  start();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  if (listeners.size === 1 && typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  now = Date.now();
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  };
}

function subscribeInactive() {
  return () => {};
}

function getSnapshot() {
  return now;
}

/** One visible one-second clock shared by every Pomodoro presentation surface. */
export function usePomodoroNow(active: boolean) {
  return useSyncExternalStore(active ? subscribe : subscribeInactive, getSnapshot, getSnapshot);
}
