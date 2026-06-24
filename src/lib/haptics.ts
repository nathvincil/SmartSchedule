/**
 * Cross-platform haptics. Uses Capacitor Haptics on iOS/Android and the
 * Web Vibration API as a graceful fallback in the browser. Every call is
 * fire-and-forget and never throws.
 */
import { Capacitor } from "@capacitor/core";
import { soundFeedback } from "./soundFeedback";

let _haptics: typeof import("@capacitor/haptics") | null = null;
let _loading: Promise<void> | null = null;
const native = Capacitor?.isNativePlatform?.() ?? false;
const USER_GESTURE_HAPTIC_WINDOW_MS = 1800;
let lastUserGestureAt = 0;
let gestureListenersAttached = false;

function markUserGesture() {
  lastUserGestureAt = Date.now();
}

function attachGestureListeners() {
  if (gestureListenersAttached || typeof window === "undefined") return;
  gestureListenersAttached = true;
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  for (const event of ["pointerdown", "touchstart", "mousedown", "click", "keydown"]) {
    window.addEventListener(event, markUserGesture, opts);
  }
}

function canBuzz() {
  attachGestureListeners();
  return Date.now() - lastUserGestureAt <= USER_GESTURE_HAPTIC_WINDOW_MS;
}

async function load() {
  if (_haptics || !native) return;
  if (!_loading) _loading = import("@capacitor/haptics").then((m) => void (_haptics = m));
  await _loading;
}

function webVibrate(ms: number | number[]) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* unsupported */
  }
}

type Style = "light" | "medium" | "heavy";

export const haptics = {
  async impact(style: Style = "light") {
    soundFeedback.impact(style);
    if (!canBuzz()) return;
    if (native) {
      await load();
      const { Haptics, ImpactStyle } = _haptics!;
      const map = { light: ImpactStyle.Light, medium: ImpactStyle.Medium, heavy: ImpactStyle.Heavy };
      Haptics.impact({ style: map[style] }).catch(() => {});
    } else {
      webVibrate(style === "heavy" ? 20 : style === "medium" ? 12 : 7);
    }
  },
  async selection() {
    soundFeedback.selection();
    if (!canBuzz()) return;
    if (native) {
      await load();
      const { Haptics, ImpactStyle } = _haptics!;
      // iOS has a dedicated crisp selection tick. Android's selection waveform is a ~100ms
      // buzz that is actually heavier and longer than a light impact, inverting the intended
      // hierarchy (selection should be the lightest cue). Use a light impact on Android so
      // "selection" feels like a quick tick on both platforms.
      if (Capacitor.getPlatform() === "android") {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      } else {
        Haptics.selectionStart().catch(() => {});
        Haptics.selectionChanged().catch(() => {});
        Haptics.selectionEnd().catch(() => {});
      }
    } else {
      webVibrate(5);
    }
  },
  async success() {
    soundFeedback.success();
    if (!canBuzz()) return;
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    } else {
      webVibrate([10, 40, 18]);
    }
  },
  async warning() {
    soundFeedback.warning();
    if (!canBuzz()) return;
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
    } else {
      webVibrate([14, 30, 14]);
    }
  },
  async error() {
    soundFeedback.error();
    if (!canBuzz()) return;
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Error }).catch(() => {});
    } else {
      webVibrate([20, 50, 20, 50, 20]);
    }
  },
};

attachGestureListeners();
