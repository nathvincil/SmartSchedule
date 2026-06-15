/**
 * Cross-platform haptics. Uses Capacitor Haptics on iOS/Android and the
 * Web Vibration API as a graceful fallback in the browser. Every call is
 * fire-and-forget and never throws.
 */
import { Capacitor } from "@capacitor/core";

let _haptics: typeof import("@capacitor/haptics") | null = null;
let _loading: Promise<void> | null = null;
const native = Capacitor?.isNativePlatform?.() ?? false;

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
    if (native) {
      await load();
      _haptics!.Haptics.selectionStart().catch(() => {});
      _haptics!.Haptics.selectionChanged().catch(() => {});
      _haptics!.Haptics.selectionEnd().catch(() => {});
    } else {
      webVibrate(5);
    }
  },
  async success() {
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    } else {
      webVibrate([10, 40, 18]);
    }
  },
  async warning() {
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Warning }).catch(() => {});
    } else {
      webVibrate([14, 30, 14]);
    }
  },
  async error() {
    if (native) {
      await load();
      const { Haptics, NotificationType } = _haptics!;
      Haptics.notification({ type: NotificationType.Error }).catch(() => {});
    } else {
      webVibrate([20, 50, 20, 50, 20]);
    }
  },
};
