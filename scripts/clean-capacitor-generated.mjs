#!/usr/bin/env node

import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const duplicateName = / \d+(?=(\.[^.]+)?$)/;
const generatedConfigName = /^config\d+\.xml$/;
const args = new Set(process.argv.slice(2));

const resetWebTargets = [
  "dist",
  "dist-server",
];

const resetNativeTargets = [
  "ios/App/App/public",
  "android/app/src/main/assets/public",
];

const resetNativeTargetsByPlatform = {
  ios: ["ios/App/App/public"],
  android: ["android/app/src/main/assets/public"],
};

const resetGradleTargets = [
  "android/.gradle",
  "android/app/build",
  "android/build",
  "android/capacitor-cordova-android-plugins/build",
];

const scanRoots = [
  { rel: "ios/App", recursive: false },
  { rel: "ios/App/App", recursive: false },
  { rel: "ios/App/App/public", recursive: true },
  { rel: "android/app/src/main/assets/public", recursive: true },
  { rel: "android/app/src/main/res", recursive: true },
];

const nativePluginBuildRoots = [
  "node_modules/@capacitor/android/capacitor",
  "node_modules/@capacitor/app/android",
  "node_modules/@capacitor/geolocation/android",
  "node_modules/@capacitor/haptics/android",
  "node_modules/@capacitor/keyboard/android",
  "node_modules/@capacitor/local-notifications/android",
  "node_modules/@capacitor/status-bar/android",
  "node_modules/@capacitor-community/in-app-review/android",
  "node_modules/@capacitor-firebase/authentication/android",
  "node_modules/@ebarooni/capacitor-calendar/android",
  "node_modules/@revenuecat/purchases-capacitor/android",
];

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function removePath(target, label = target) {
  if (!(await exists(target))) return 0;
  await rm(target, { recursive: true, force: true });
  console.log(`[clean] removed ${label}`);
  return 1;
}

function shouldRemoveGeneratedName(name) {
  return duplicateName.test(name) || generatedConfigName.test(name);
}

async function removeNumberedChildren(dir, { recursive = true } = {}) {
  if (!(await exists(dir))) return 0;
  let removed = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (shouldRemoveGeneratedName(entry.name)) {
      removed += await removePath(fullPath, path.relative(root, fullPath));
      continue;
    }
    if (recursive && entry.isDirectory()) removed += await removeNumberedChildren(fullPath);
  }
  return removed;
}

async function main() {
  let removed = 0;

  if (args.has("--reset") || args.has("--reset-web")) {
    for (const rel of resetWebTargets) {
      removed += await removePath(path.join(root, rel), rel);
    }
  }

  if (args.has("--reset") || args.has("--reset-native")) {
    let targets = resetNativeTargets;
    if (args.has("--ios-only")) targets = resetNativeTargetsByPlatform.ios;
    else if (args.has("--android-only")) targets = resetNativeTargetsByPlatform.android;

    for (const rel of targets) {
      removed += await removePath(path.join(root, rel), rel);
    }
  }

  if (args.has("--reset-gradle") || args.has("--deep-native")) {
    for (const rel of resetGradleTargets) {
      removed += await removePath(path.join(root, rel), rel);
    }
  }

  if (args.has("--reset-plugin-builds") || args.has("--deep-native")) {
    for (const rel of nativePluginBuildRoots) {
      const base = path.join(root, rel);
      removed += await removePath(path.join(base, "build"), `${rel}/build`);
      removed += await removeNumberedChildren(base);
    }
  }

  for (const scanRoot of scanRoots) {
    removed += await removeNumberedChildren(path.join(root, scanRoot.rel), {
      recursive: scanRoot.recursive,
    });
  }

  if (removed === 0) console.log("[clean] generated Capacitor artifacts already clean");
}

main().catch((error) => {
  console.error("[clean] failed:", error);
  process.exit(1);
});
