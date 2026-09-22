#!/usr/bin/env node

import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const version = process.env.IOS_VERSION_STRING || "1.7.16";
const build = process.env.IOS_BUILD_NUMBER || "76";
const releaseIpaPath = path.join(root, "ios", "build", `export-${version}-build${build}`, "App.ipa");
const legacyIpaPath = path.join(root, "ios", "build", "export", "App.ipa");
const ipaPath = process.env.IOS_IPA_PATH || (existsSync(releaseIpaPath) ? releaseIpaPath : legacyIpaPath);
const apiKey = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const apiIssuer = process.env.APP_STORE_CONNECT_ISSUER_ID || "";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${apiKey}.p8`);

if (!existsSync(ipaPath)) {
  console.error(`[upload:testflight] IPA not found: ${ipaPath}`);
  console.error("[upload:testflight] Run the iOS archive/export flow first.");
  process.exit(1);
}

const appleSignInCheck = spawnSync(
  process.execPath,
  [path.join(root, "scripts", "verify-ios-apple-signin-artifact.mjs"), ipaPath],
  { stdio: "inherit" },
);
if (appleSignInCheck.status !== 0) {
  console.error("[upload:testflight] Refusing to upload an IPA that has not passed the signed Apple sign-in verification.");
  process.exit(appleSignInCheck.status ?? 1);
}

if (!existsSync(p8Path)) {
  console.error(`[upload:testflight] API key file not found: ${p8Path}`);
  process.exit(1);
}

if (!apiIssuer.trim()) {
  console.error("[upload:testflight] Missing APP_STORE_CONNECT_ISSUER_ID.");
  console.error("[upload:testflight] Export succeeded; upload still needs the App Store Connect issuer ID for this API key.");
  process.exit(1);
}

const result = spawnSync(
  "xcrun",
  [
    "altool",
    "--upload-app",
    "-f",
    ipaPath,
    "--type",
    "ios",
    "--apiKey",
    apiKey,
    "--apiIssuer",
    apiIssuer,
    "--p8-file-path",
    p8Path,
    "--show-progress",
    "--output-format",
    "json",
  ],
  { encoding: "utf8" }
);

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

const output = `${result.stdout || ""}\n${result.stderr || ""}`;
if (result.error || result.status !== 0 || /Upload failed\.|Validation failed|"product-errors"\s*:\s*\[\s*\{/i.test(output)) {
  process.exit(result.status || 1);
}
