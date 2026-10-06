#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iosAppDir = path.join(root, "ios", "App");
const podsDir = path.join(iosAppDir, "Pods");
const duplicateName = / \d+(?=(\.[^.]+)?$)/;

const storeKitConfig = path.join(iosAppDir, "Fasti.storekit");
const sharedScheme = path.join(iosAppDir, "App.xcodeproj", "xcshareddata", "xcschemes", "App.xcscheme");
const xcodeBuildDir = path.join(iosAppDir, "build");

const canaryFiles = [
  "Pods/AppAuth/Sources/AppAuthCore/OIDAuthStateChangeDelegate.h",
  "Pods/AppAuth/Sources/AppAuthCore/OIDClientMetadataParameters.h",
  "Pods/AppAuth/Sources/AppAuthCore/OIDScopes.h",
  "Pods/AppAuth/Sources/AppAuthCore/OIDScopeUtilities.h",
  "Pods/GoogleUtilities/GoogleUtilities/Common/GULLoggerCodes.h",
  "Pods/RevenueCat/Sources/Networking/Caching/OfferingsCallback.swift",
  "Pods/RevenueCat/Sources/Purchasing/SimulatedStore/SimulatedStoreTransaction.swift",
  "Pods/GTMAppAuth/GTMAppAuth/Sources/AuthSessionDelegate.swift",
  "Pods/GTMAppAuth/GTMAppAuth/Sources/AuthSessionStore.swift",
  "Pods/FirebaseAppCheckInterop/FirebaseAppCheck/Interop/Public/FirebaseAppCheckInterop/FIRAppCheckTokenResultInterop.h",
  "Pods/IONGeolocationLib/IONGeolocationLib.xcframework/Info.plist",
];

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function isEmptyDir(target) {
  try {
    return (await readdir(target)).length === 0;
  } catch {
    return false;
  }
}

function canonicalName(name) {
  return name.replace(duplicateName, "");
}

/** iCloud conflict copies look like "Foo 2.xcframework" while "Foo.xcframework" is empty. */
async function healDuplicateEntries(dir) {
  if (!(await exists(dir))) return 0;
  let healed = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (!duplicateName.test(entry.name)) {
      if (entry.isDirectory()) healed += await healDuplicateEntries(fullPath);
      continue;
    }

    const targetName = canonicalName(entry.name);
    const targetPath = path.join(dir, targetName);
    const targetPresent = await exists(targetPath);
    const targetEmpty = targetPresent && entry.isDirectory() && (await isEmptyDir(targetPath));

    if (!targetPresent || targetEmpty) {
      if (targetEmpty) await rm(targetPath, { recursive: true, force: true });
      await rename(fullPath, targetPath);
      console.log(`[repair:ios] restored ${path.relative(iosAppDir, targetPath)}`);
      healed += 1;
      if (entry.isDirectory()) healed += await healDuplicateEntries(targetPath);
      continue;
    }

    await rm(fullPath, { recursive: true, force: true });
    console.log(`[repair:ios] removed duplicate ${path.relative(iosAppDir, fullPath)}`);
    healed += 1;
  }
  return healed;
}

function missingPods() {
  return canaryFiles.filter((rel) => !existsSync(path.join(iosAppDir, rel)));
}

function podsNeedDeploymentTargetAlignment() {
  const projectPath = path.join(podsDir, "Pods.xcodeproj", "project.pbxproj");
  if (!existsSync(projectPath)) return false;
  const project = readFileSync(projectPath, "utf8");
  return [...project.matchAll(/IPHONEOS_DEPLOYMENT_TARGET\s*=\s*([0-9.]+);/g)]
    .some(([, version]) => Number.parseFloat(version) < 15);
}

function runPodInstall({ clean = false } = {}) {
  if (clean) {
    console.log("[repair:ios] removing Pods for a clean reinstall");
    spawnSync("rm", ["-rf", "Pods", "Podfile.lock"], { cwd: iosAppDir, stdio: "inherit" });
  } else {
    console.log("[repair:ios] running CocoaPods install");
  }

  const result = spawnSync("pod", ["install"], {
    cwd: iosAppDir,
    env: { ...process.env, LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" },
    stdio: "inherit",
  });
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

async function ensureStoreKitScheme() {
  const source = path.join(root, "ios", "Fasti.storekit");
  if (!(await exists(storeKitConfig)) && (await exists(source))) {
    const { cp } = await import("node:fs/promises");
    await cp(source, storeKitConfig);
    console.log("[repair:ios] copied Fasti.storekit into ios/App");
  }
  if (!(await exists(sharedScheme))) {
    console.warn("[repair:ios] missing shared App.xcscheme — StoreKit config may not load; commit ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme");
  } else if (!(await exists(storeKitConfig))) {
    console.warn("[repair:ios] Fasti.storekit missing — RevenueCat offerings will fail in the simulator until StoreKit config is present");
  }
}

async function removeStaleXcodeBuildOutput() {
  // Capacitor's iOS dependency update runs `xcodebuild clean`. A build directory
  // left by a previous tool, IDE, or interrupted build can lack Xcode's ownership
  // xattr and make that clean fail before CocoaPods is even evaluated. This is
  // disposable generated output; the real device build uses ~/Library/Caches.
  if (!(await exists(xcodeBuildDir))) return;
  await rm(xcodeBuildDir, { recursive: true, force: true });
  console.log("[repair:ios] removed stale ios/App/build output");
}

async function main() {
  await ensureStoreKitScheme();
  await removeStaleXcodeBuildOutput();
  const healed = await healDuplicateEntries(podsDir);
  if (healed > 0) console.log(`[repair:ios] healed ${healed} iCloud conflict path(s)`);

  const missing = missingPods();
  const needsDeploymentTargetAlignment = podsNeedDeploymentTargetAlignment();
  if (missing.length === 0 && !needsDeploymentTargetAlignment) {
    console.log("[repair:ios] CocoaPods look intact");
    return;
  }

  if (needsDeploymentTargetAlignment) {
    console.log("[repair:ios] generated Pods project contains iOS targets below 15; running pod install to apply the Podfile minimum");
  }
  if (missing.length > 0) {
    console.log(`[repair:ios] missing ${missing.length} pod file(s); likely iCloud eviction`);
  }
  for (const file of missing) console.log(`  - ${file}`);
  runPodInstall();

  let stillMissing = missingPods();
  if (stillMissing.length > 0) {
    runPodInstall({ clean: true });
    stillMissing = missingPods();
  }

  if (stillMissing.length > 0) {
    console.error("[repair:ios] pod install completed but files are still missing:");
    for (const file of stillMissing) console.error(`  - ${file}`);
    console.error("[repair:ios] keep the project on local disk (not iCloud) or download Pods before building.");
    process.exit(1);
  }

  if (podsNeedDeploymentTargetAlignment()) {
    console.error("[repair:ios] pod install completed but Pods.xcodeproj still contains an iOS deployment target below 15.0");
    process.exit(1);
  }

  console.log("[repair:ios] CocoaPods repaired");
}

main().catch((error) => {
  console.error("[repair:ios] failed:", error);
  process.exit(1);
});
