#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspace = path.join(root, "ios", "App", "App.xcworkspace");

if (!existsSync(workspace)) {
  console.error(`[ios] workspace not found: ${workspace}`);
  process.exit(1);
}

spawnSync("open", [workspace], { stdio: "inherit" });

console.log("");
console.log("[ios] Opened App.xcworkspace in Xcode.");
console.log("[ios] To run on your iPhone:");
console.log("  1. Plug in and unlock your phone (Trust this Mac if prompted).");
console.log("  2. In the Xcode toolbar, pick your iPhone — e.g. Baldski0 — NOT a Simulator or “Any iOS Device”.");
console.log("  3. Press Run (⌘R), not just Build (⌘B).");
console.log("");
console.log("[ios] CLI alternative: npm run ios:device");
