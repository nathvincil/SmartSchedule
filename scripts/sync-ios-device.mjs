#!/usr/bin/env node

import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iosAppDir = path.join(root, "ios", "App");
const podfilePath = path.join(iosAppDir, "Podfile");
const lockfilePath = path.join(iosAppDir, "Podfile.lock");
const podsManifestPath = path.join(iosAppDir, "Pods", "Manifest.lock");
const workspaceDataPath = path.join(iosAppDir, "App.xcworkspace", "contents.xcworkspacedata");
const originalPodfile = readFileSync(podfilePath, "utf8");
const originalLockfile = readFileSync(lockfilePath, "utf8");
const originalWorkspaceData = readFileSync(workspaceDataPath, "utf8");
const modulesPath = realpathSync(path.join(root, "node_modules"));
const modulesRelativePath = path.relative(iosAppDir, modulesPath).split(path.sep).join("/");
const googlePodPath = `${modulesRelativePath}/@capacitor-firebase/authentication`;
const googleSubspec = /(pod\s+['"]CapacitorFirebaseAuthentication\/Google['"],\s*:path\s*=>\s*)['"][^'"]+['"]/;

if (!googleSubspec.test(originalPodfile)) {
  console.error("[ios:device] could not find the Firebase Google Sign-In pod declaration in ios/App/Podfile");
  process.exit(1);
}

const syncPodfile = originalPodfile.replace(googleSubspec, `$1'${googlePodPath}'`);
let status = 1;

try {
  writeFileSync(podfilePath, syncPodfile);
  const result = spawnSync("cap", ["sync", "ios"], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  status = result.status ?? 1;
} catch (error) {
  console.error(`[ios:device] Capacitor sync failed: ${error.message}`);
} finally {
  writeFileSync(podfilePath, originalPodfile);
  writeFileSync(lockfilePath, originalLockfile);
  writeFileSync(podsManifestPath, originalLockfile);
  writeFileSync(workspaceDataPath, originalWorkspaceData);
}

process.exit(status);
