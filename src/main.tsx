import React from "react";
import ReactDOM from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import App from "./App";
import { MotionConfig } from "motion/react";
import "./index.css";

document.documentElement.dataset.appSurface = Capacitor.isNativePlatform() ? "native" : "web";
document.documentElement.dataset.appPlatform = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : "web";

// Native mobile chrome (status bar + keyboard). No-ops gracefully on web.
async function initNative() {
  try {
    if (!Capacitor.isNativePlatform()) return;
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: "#0a0a0f" });
  } catch {
    /* web / plugin unavailable */
  }
}
initNative();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user"><App /></MotionConfig>
  </React.StrictMode>
);
