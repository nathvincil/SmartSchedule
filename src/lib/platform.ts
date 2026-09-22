import { Capacitor } from "@capacitor/core";

/** True only inside the Android native shell. Web and iOS keep their existing presentation. */
export const isAndroidNative = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
