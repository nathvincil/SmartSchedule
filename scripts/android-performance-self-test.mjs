import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");

const controller = read("src/components/PomodoroController.tsx");
assert.equal(controller.includes("setInterval"), false, "Pomodoro controller must wake at phase boundaries, not poll each second");
assert.match(controller, /setTimeout/);

const pomodoroTimer = read("src/components/PomodoroTimer.tsx");
assert.equal(pomodoroTimer.includes("setInterval(() => setNow"), false, "Pomodoro timer must use the shared Pomodoro clock");
const homeScreen = read("src/screens/HomeScreen.tsx");
assert.match(homeScreen, /function PomodoroTodayCard[\s\S]*usePomodoroNow/);

const clock = read("src/lib/pomodoroClock.ts");
assert.match(clock, /listeners = new Set/);
assert.match(clock, /setInterval\(notify, 1000\)/);
assert.match(clock, /visibilitychange/);

const app = read("src/App.tsx");
assert.match(app, /!isAndroidNative && <div className="theme-motion-layer"/);

const css = read("src/index.css");
assert.match(css, /html\[data-app-platform="android"\] \.theme-motion-layer/);
assert.match(css, /html\[data-app-platform="android"\] \.glass-chrome/);
assert.match(css, /theme-preview-slide-placeholder/);
assert.match(css, /html\[data-app-platform="android"\] \.aurora::before/);
assert.match(css, /html\[data-app-platform="android"\] \.theme-backdrop/);
assert.equal(css.includes(".theme-preview-slide {\n  content-visibility: auto;"), false, "preview slides must not use Android-unstable content visibility containment");
assert.equal(css.includes(".theme-shop-card {\n  content-visibility: auto;"), false, "theme cards must not use Android-unstable content visibility containment");

const preview = read("src/components/ThemePreviewSheet.tsx");
assert.match(preview, /Math\.abs\(index - activeIndex\) <= 1/);

const calendar = read("src/screens/CalendarScreen.tsx");
assert.match(calendar, /layout=\{!isAndroidNative\}/);

const widgetBridge = read("src/lib/widgetBridge.ts");
assert.equal((widgetBridge.match(/await WidgetBridge\.reload\(\)/g) || []).length, 0, "native widget export must not redraw every widget twice");

const telemetry = read("src/lib/runtimeTelemetry.ts");
assert.match(telemetry, /SURFACE_SAMPLE_MS = 1_200/);
assert.match(telemetry, /SURFACE_COOLDOWN_MS = 5 \* 60_000/);
assert.match(telemetry, /visibilityState === "visible"/);
assert.match(telemetry, /runtime_frame_sample/);
assert.match(telemetry, /runtime_longtask_summary/);
assert.match(telemetry, /requestAnimationFrame/);
assert.match(telemetry, /cancelAnimationFrame/);

const gradle = read("android/app/build.gradle");
assert.match(gradle, /minifyEnabled true/);
assert.match(gradle, /shrinkResources true/);
assert.match(gradle, /proguard-android-optimize\.txt/);
const proguard = read("android/app/proguard-rules.pro");
assert.match(proguard, /com\.getfasti\.app\.\*Plugin/);
assert.match(proguard, /PomodoroForegroundService/);

console.log("android performance self-test passed");
