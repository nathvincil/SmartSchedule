/**
 * Lightweight UI sound effects using the Web Audio API. Runs in the browser
 * and Capacitor webviews, only after a recent user gesture, and silently
 * no-ops when audio is unavailable or disabled in settings.
 */
import { useStore } from "./store";

type ImpactStyle = "light" | "medium" | "heavy";

const USER_GESTURE_WINDOW_MS = 1800;
const KIND_COOLDOWN_MS = 60;

let ctx: AudioContext | null = null;
let lastUserGestureAt = 0;
let gestureListenersAttached = false;
const lastPlayedAt = new Map<string, number>();

function markUserGesture() {
  lastUserGestureAt = Date.now();
  void resumeContext();
}

function attachGestureListeners() {
  if (gestureListenersAttached || typeof window === "undefined") return;
  gestureListenersAttached = true;
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  for (const event of ["pointerdown", "touchstart", "mousedown", "click", "keydown"]) {
    window.addEventListener(event, markUserGesture, opts);
  }
}

function soundEnabled() {
  try {
    return useStore.getState().soundEffectsEnabled !== false;
  } catch {
    return true;
  }
}

function canPlay(kind: string) {
  attachGestureListeners();
  if (!soundEnabled()) return false;
  if (typeof window === "undefined") return false;
  if (Date.now() - lastUserGestureAt > USER_GESTURE_WINDOW_MS) return false;
  const lastAt = lastPlayedAt.get(kind) || 0;
  if (Date.now() - lastAt < KIND_COOLDOWN_MS) return false;
  lastPlayedAt.set(kind, Date.now());
  return true;
}

function getContext(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

async function resumeContext() {
  const audio = getContext();
  if (!audio || audio.state !== "suspended") return;
  try {
    await audio.resume();
  } catch {
    /* ignored */
  }
}

function tone(opts: {
  at?: number;
  freq: number;
  toFreq?: number;
  duration: number;
  volume: number;
  type?: OscillatorType;
}) {
  const audio = getContext();
  if (!audio) return;
  const start = audio.currentTime + (opts.at || 0);
  const end = start + opts.duration;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = opts.type || "sine";
  osc.frequency.setValueAtTime(opts.freq, start);
  if (opts.toFreq && opts.toFreq !== opts.freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.toFreq), end);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, opts.volume), start + Math.min(0.01, opts.duration * 0.28));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(start);
  osc.stop(end + 0.01);
}

function playImpact(style: ImpactStyle) {
  if (!canPlay(`impact:${style}`)) return;
  void resumeContext();
  if (style === "heavy") {
    tone({ freq: 210, toFreq: 150, duration: 0.075, volume: 0.024, type: "triangle" });
    return;
  }
  if (style === "medium") {
    tone({ freq: 280, toFreq: 220, duration: 0.055, volume: 0.018, type: "triangle" });
    return;
  }
  tone({ freq: 380, toFreq: 300, duration: 0.04, volume: 0.013, type: "triangle" });
}

function playSelection() {
  if (!canPlay("selection")) return;
  void resumeContext();
  tone({ freq: 620, toFreq: 760, duration: 0.05, volume: 0.014, type: "sine" });
}

function playSuccess() {
  if (!canPlay("success")) return;
  void resumeContext();
  tone({ at: 0, freq: 520, toFreq: 610, duration: 0.07, volume: 0.02, type: "sine" });
  tone({ at: 0.055, freq: 650, toFreq: 820, duration: 0.09, volume: 0.024, type: "sine" });
}

function playWarning() {
  if (!canPlay("warning")) return;
  void resumeContext();
  tone({ at: 0, freq: 500, toFreq: 430, duration: 0.09, volume: 0.018, type: "triangle" });
  tone({ at: 0.08, freq: 440, toFreq: 360, duration: 0.11, volume: 0.016, type: "triangle" });
}

function playError() {
  if (!canPlay("error")) return;
  void resumeContext();
  tone({ at: 0, freq: 420, toFreq: 300, duration: 0.09, volume: 0.024, type: "sawtooth" });
  tone({ at: 0.085, freq: 340, toFreq: 240, duration: 0.14, volume: 0.022, type: "sawtooth" });
}

export const soundFeedback = {
  impact: playImpact,
  selection: playSelection,
  success: playSuccess,
  warning: playWarning,
  error: playError,
};

attachGestureListeners();
