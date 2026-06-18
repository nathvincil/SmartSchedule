import { Capacitor } from "@capacitor/core";

export function storeSettingsLabel(): string {
  const platform = Capacitor?.getPlatform?.();
  if (platform === "ios") return "App Store settings";
  if (platform === "android") return "Google Play settings";
  return "your subscription settings";
}
