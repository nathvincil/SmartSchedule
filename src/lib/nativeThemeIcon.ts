import { Capacitor, registerPlugin } from "@capacitor/core";
import type { Accent } from "./tiers";

type ThemeIconResult = { theme: string; changed: boolean; supported: boolean };

interface ThemeIconBridgePlugin {
  setIcon(options: { theme: Accent }): Promise<ThemeIconResult>;
}

const ThemeIconBridge = registerPlugin<ThemeIconBridgePlugin>("ThemeIconBridge");

let appliedTheme: Accent | null = null;
let requestedTheme: Accent | null = null;
let iconUpdate: Promise<ThemeIconResult | null> | null = null;

/** Synchronizes the installed launcher icon with a theme selected by the user.
 * Native platforms only accept app icons bundled at build time, so every
 * catalog theme has an alternate that preserves the Fasti artwork. */
export function applyNativeThemeIcon(theme: Accent): Promise<ThemeIconResult | null> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(null);
  requestedTheme = theme;
  if (iconUpdate) return iconUpdate;

  iconUpdate = (async () => {
    let result: ThemeIconResult | null = null;
    while (requestedTheme) {
      const nextTheme = requestedTheme;
      requestedTheme = null;
      if (nextTheme === appliedTheme) continue;
      result = await ThemeIconBridge.setIcon({ theme: nextTheme });
      if (result?.supported) appliedTheme = nextTheme;
    }
    return result;
  })().finally(() => {
    iconUpdate = null;
  });
  return iconUpdate;
}
