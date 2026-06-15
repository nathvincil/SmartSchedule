#!/usr/bin/env node

import { cp, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const duplicateName = / \d+(?=(\.[^.]+)?$)/;

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function removePath(target) {
  if (!(await exists(target))) return 0;
  await rm(target, { recursive: true, force: true });
  console.log(`[repair] removed ${path.relative(root, target)}`);
  return 1;
}

async function removeNumberedChildren(dir) {
  if (!(await exists(dir))) return 0;
  let removed = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (duplicateName.test(entry.name)) {
      removed += await removePath(fullPath);
      continue;
    }
    if (entry.isDirectory()) removed += await removeNumberedChildren(fullPath);
  }
  return removed;
}

const androidSourcePatches = [
  {
    packageName: "@capacitor/local-notifications",
    version: "7.0.6",
    patchPath: "patches/capacitor-local-notifications-7.0.6/android/src/main",
    targetPath: "android/src/main",
  },
  {
    packageName: "@capacitor/status-bar",
    version: "7.0.6",
    patchPath: "patches/capacitor-status-bar-7.0.6/android/src/main",
    targetPath: "android/src/main",
  },
  {
    packageName: "@ebarooni/capacitor-calendar",
    version: "7.2.0",
    patchPath: "patches/ebarooni-capacitor-calendar-7.2.0/android/src/main/java",
    targetPath: "android/src/main/java",
  },
  {
    packageName: "@revenuecat/purchases-capacitor",
    version: "11.3.2",
    patchPath: "patches/revenuecat-purchases-capacitor-11.3.2/android/src/main",
    targetPath: "android/src/main",
  },
];

async function repairAndroidSource({ packageName, version, patchPath, targetPath }) {
  const packageDir = path.join(root, "node_modules", packageName);
  const packageJson = path.join(packageDir, "package.json");
  if (!(await exists(packageJson))) return 0;

  const pkg = JSON.parse(await readFile(packageJson, "utf8"));
  if (pkg.version !== version) {
    console.log(`[repair] skipped ${packageName}@${pkg.version}`);
    return 0;
  }

  const patchSource = path.join(root, patchPath);
  const target = path.join(packageDir, targetPath);
  const androidRoot = path.join(packageDir, "android");
  await removeNumberedChildren(androidRoot);
  await mkdir(path.dirname(target), { recursive: true });
  await cp(patchSource, target, { recursive: true });
  await removeNumberedChildren(androidRoot);
  console.log(`[repair] patched ${packageName} Android sources`);
  return 1;
}

async function main() {
  let repaired = 0;
  for (const sourcePatch of androidSourcePatches) {
    repaired += await repairAndroidSource(sourcePatch);
  }
  if (repaired === 0) console.log("[repair] Android dependencies already compatible");
}

main().catch((error) => {
  console.error("[repair] failed:", error);
  process.exit(1);
});
