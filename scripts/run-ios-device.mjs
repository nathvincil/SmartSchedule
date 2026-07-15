#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iosAppDir = path.join(root, "ios", "App");
const bundleId = "com.getfasti.app";

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);
}

function capture(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  if ((result.status ?? 1) !== 0) return "";
  return result.stdout || "";
}

function connectedDevices() {
  const out = capture("xcrun", ["xctrace", "list", "devices"]);
  const devices = [];
  let inDevices = false;
  for (const line of out.split("\n")) {
    if (line.startsWith("== Devices ==")) {
      inDevices = true;
      continue;
    }
    if (line.startsWith("== ")) break;
    if (!inDevices) continue;
    // Physical device UDIDs use Apple's shorter hardware format while
    // simulators use 36-character UUIDs. Accept both forms from xctrace.
    const match = line.match(/^(.+?) \(([^)]+)\) \(([0-9A-Fa-f-]{24,36})\)$/);
    if (!match) continue;
    const [, name, os, id] = match;
    if (/simulator|watch|mac/i.test(name)) continue;
    if (!/\d+\.\d+/.test(os)) continue;
    devices.push({ name: name.trim(), os, id });
  }
  return devices;
}

function findBuiltApp() {
  const derivedRoot = path.join(process.env.HOME || "", "Library", "Developer", "Xcode", "DerivedData");
  const marker = path.join(derivedRoot, "App-cqqsplxjhwvwwxdbkqwkzjaebiec", "Build", "Products", "Debug-iphoneos", "App.app");
  if (existsSync(marker)) return marker;
  const list = capture("find", [derivedRoot, "-path", "*/Debug-iphoneos/App.app", "-maxdepth", "6"]);
  const candidates = list
    .split("\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .sort((a, b) => (existsSync(b) ? 1 : 0) - (existsSync(a) ? 1 : 0));
  return candidates[0] || "";
}

const devices = connectedDevices();
if (!devices.length) {
  console.error("[ios:device] no iPhone/iPad detected over USB or network.");
  console.error("[ios:device] plug in your phone, unlock it, tap Trust, and enable Developer Mode (Settings → Privacy & Security).");
  process.exit(1);
}

const device = devices[0];
if (devices.length > 1) {
  console.log(`[ios:device] multiple devices found; using ${device.name} (${device.id})`);
}

console.log(`[ios:device] building for ${device.name} (${device.os})`);
run("xcodebuild", [
  "-workspace", "App.xcworkspace",
  "-scheme", "App",
  "-configuration", "Debug",
  "-destination", `id=${device.id}`,
  "-allowProvisioningUpdates",
  "build",
], { cwd: iosAppDir });

const appPath = findBuiltApp();
if (!appPath) {
  console.error("[ios:device] build finished but App.app was not found in DerivedData");
  process.exit(1);
}

console.log(`[ios:device] installing ${appPath}`);
run("xcrun", ["devicectl", "device", "install", "app", "--device", device.id, appPath]);

console.log(`[ios:device] launching ${bundleId}`);
const launch = spawnSync("xcrun", ["devicectl", "device", "process", "launch", "--device", device.id, bundleId], {
  stdio: "inherit",
});
if ((launch.status ?? 1) !== 0) {
  console.warn("[ios:device] installed successfully — open Fasti on your phone manually if it did not launch.");
  console.warn("[ios:device] first install? Settings → General → VPN & Device Management → trust your developer certificate.");
} else {
  console.log("[ios:device] done");
}
