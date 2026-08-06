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
      // The app uses the Firebase JS SDK as the source of truth. Keep native
      // auth in credential-only mode so Apple/Google tokens are not consumed
      // before `src/lib/cloudSync.ts` signs into the JS Auth instance.
      skipNativeAuth: true,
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
    // Android 15+ enforces edge-to-edge and no longer honors styles.xml's
    // statusBarColor reserving native space for the status bar — the WebView
    // draws full-screen regardless of that setting. Without this, Android 16
    // (API 36) showed header content (e.g. Calendar's title/icon row) drawing
    // directly under the status bar icons. "force" is Capacitor's own margin
    // adjustment for this (added 7.1.0) — it insets the WebView natively, so
    // it doesn't depend on the app's CSS handling anything extra. Android-only
    // by construction (nested under `android`); iOS config is untouched.
    adjustMarginsForEdgeToEdge: "force",
  },
};

export default config;
