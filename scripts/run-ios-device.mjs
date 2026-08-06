#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iosAppDir = path.join(root, "ios", "App");
const bundleId = "com.getfasti.app";

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

function connectedDevices() {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "fasti-ios-devices-"));
  const jsonPath = path.join(tempDir, "devices.json");
  try {
    const result = spawnSync("xcrun", ["devicectl", "list", "devices", "--json-output", jsonPath], { encoding: "utf8" });
    if ((result.status ?? 1) !== 0 || !existsSync(jsonPath)) return [];
    const parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
    return (parsed?.result?.devices || [])
      .filter((device) => (
        device?.hardwareProperties?.platform === "iOS"
        && device?.hardwareProperties?.deviceType === "iPhone"
        && device?.hardwareProperties?.reality === "physical"
        && device?.connectionProperties?.pairingState === "paired"
        && device?.connectionProperties?.tunnelState !== "unavailable"
        && device?.deviceProperties?.developerModeStatus === "enabled"
      ))
      .map((device) => ({
        name: device.deviceProperties.name,
        os: device.deviceProperties.osVersionNumber,
        id: device.hardwareProperties.udid,
        identifier: device.identifier,
        model: device.hardwareProperties.marketingName,
        lastConnectedAt: device.connectionProperties.lastConnectionDate || "",
      }));
  } catch {
    return [];
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function selectDevice(devices) {
  const requested = (process.env.FASTI_IOS_DEVICE || process.env.FASTI_IOS_DEVICE_ID || "").trim().toLowerCase();
  if (requested) {
    const matching = devices.find((device) => [device.id, device.identifier, device.name, device.model]
      .some((value) => value?.toLowerCase() === requested));
    if (!matching) {
      console.error(`[ios:device] no available iPhone matches ${requested}.`);
      process.exit(1);
    }
    return matching;
  }
  if (devices.length === 1) return devices[0];
  if (devices.length > 1) {
    console.error("[ios:device] more than one iPhone is available. Choose one with FASTI_IOS_DEVICE=<name-or-UDID>.");
    for (const device of devices) console.error(`  - ${device.name} (${device.model}, ${device.os}, ${device.id})`);
    process.exit(1);
  }
  return null;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const devices = connectedDevices();
const device = selectDevice(devices);
if (!device) {
  console.error("[ios:device] no available iPhone found over USB or your paired local network.");
  console.error("[ios:device] unlock your phone, connect it to this Mac or the same Wi-Fi network, then enable Developer Mode in Settings → Privacy & Security.");
  process.exit(1);
}

// DerivedData must be stable (not os.tmpdir()/"/var/folders/.../T", which the OS can prune
// mid-build and break Xcode's Explicit Modules .pcm cache — "module file not found") AND
// outside any iCloud-synced folder (this repo lives under ~/Desktop, which iCloud Drive's
// "Desktop & Documents" sync tags with com.apple.fileprovider/FinderInfo xattrs that make
// codesign refuse the .app bundle: "resource fork, Finder information... not allowed").
// ~/Library/Caches is the OS-sanctioned spot for disposable build caches and satisfies both.
const derivedData = path.join(os.homedir(), "Library", "Caches", "fasti-ios-device-builds", device.id);
const appPath = path.join(derivedData, "Build", "Products", "Debug-iphoneos", "App.app");

console.log(`[ios:device] building for ${device.name} (${device.model}, iOS ${device.os})`);
run("xcodebuild", [
  "-workspace", "App.xcworkspace",
  "-scheme", "App",
  "-configuration", "Debug",
  "-destination", `id=${device.id}`,
  "-derivedDataPath", derivedData,
  "-allowProvisioningUpdates",
  "build",
], { cwd: iosAppDir });

if (!existsSync(appPath)) {
  console.error("[ios:device] build finished but App.app was not found in DerivedData");
  process.exit(1);
}

console.log(`[ios:device] installing ${appPath}`);
run("xcrun", ["devicectl", "device", "install", "app", "--device", device.id, appPath]);

console.log(`[ios:device] launching ${bundleId} in the foreground`);
let launched = false;
for (let attempt = 1; attempt <= 15; attempt += 1) {
  const launch = spawnSync("xcrun", ["devicectl", "device", "process", "launch", "--device", device.id, "--terminate-existing", "--activate", bundleId], {
    stdio: "inherit",
  });
  if ((launch.status ?? 1) === 0) {
    launched = true;
    break;
  }
  if (attempt === 1) {
    console.warn("[ios:device] unlock your iPhone to let iOS open Fasti. Retrying for up to 30 seconds...");
  }
  await sleep(2_000);
}

if (launched) {
  console.log("[ios:device] done");
} else {
  console.warn("[ios:device] installed successfully, but iOS did not allow the foreground launch while the phone was locked.");
  console.warn("[ios:device] unlock the phone and run `npm run ios` again to install and open Fasti automatically.");
  console.warn("[ios:device] first install? Settings → General → VPN & Device Management → trust your developer certificate.");
}
