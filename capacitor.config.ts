/// <reference types="@capacitor-firebase/authentication" />

import type { CapacitorConfig } from "@capacitor/cli";

const platform = process.env.CAPACITOR_PLATFORM;
const appleSignInEnabled =
  platform !== "android" && process.env.CAPACITOR_ENABLE_APPLE_SIGN_IN !== "false";
const authProviders = appleSignInEnabled ? ["apple.com", "google.com"] : ["google.com"];

const config: CapacitorConfig = {
  appId: "com.getfasti.app",
  appName: "Fasti",
  webDir: "dist",
  backgroundColor: "#0a0a0f",
  plugins: {
    StatusBar: {
      style: "DARK",
      backgroundColor: "#0a0a0f",
      overlaysWebView: false,
    },
    Keyboard: {
      resize: "native" as import("@capacitor/keyboard").KeyboardResize,
    },
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: authProviders,
    },
  },
  ios: {
    // edge-to-edge: the web layer paints the safe areas (handled via CSS env()),
    // so the bottom home-indicator area shows the themed app background — no black bar.
    contentInset: "never",
    scrollEnabled: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
  },
};

export default config;
