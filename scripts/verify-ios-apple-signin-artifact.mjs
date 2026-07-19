#!/usr/bin/env node

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import plist from "plist";

const ipaPath = path.resolve(process.argv[2] || "ios/build/export/App.ipa");
const expectedAppIdentifier = "YFRGT73H75.com.getfasti.app";

function fail(message) {
  console.error(`[ios:apple-signin:verify] ${message}`);
  process.exit(1);
}

if (!existsSync(ipaPath)) fail(`IPA not found: ${ipaPath}`);

const tempDir = mkdtempSync(path.join(os.tmpdir(), "fasti-apple-signin-"));
try {
  execFileSync("unzip", ["-qq", ipaPath, "-d", tempDir], { stdio: "pipe" });
  const appPath = path.join(tempDir, "Payload", "App.app");
  const profilePath = path.join(appPath, "embedded.mobileprovision");
  if (!existsSync(appPath)) fail("IPA does not contain Payload/App.app.");
  if (!existsSync(profilePath)) fail("IPA is missing its embedded provisioning profile.");

  const entitlementsXml = execFileSync("codesign", ["-d", "--entitlements", ":-", appPath], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const entitlements = plist.parse(entitlementsXml);
  const profileXml = execFileSync("security", ["cms", "-D", "-i", profilePath], { encoding: "utf8" });
  const profile = plist.parse(profileXml);
  const signedApple = entitlements["com.apple.developer.applesignin"];
  const profiledApple = profile.Entitlements?.["com.apple.developer.applesignin"];

  if (entitlements["application-identifier"] !== expectedAppIdentifier) {
    fail(`signed application identifier is ${String(entitlements["application-identifier"] || "missing")}, expected ${expectedAppIdentifier}.`);
  }
  if (entitlements["get-task-allow"] !== false) fail("IPA is not distribution signed (`get-task-allow` must be false).");
  if (entitlements["aps-environment"] !== "production") fail("IPA must be signed for production push notifications.");
  if (!Array.isArray(signedApple) || !signedApple.includes("Default")) fail("signed IPA is missing the Sign in with Apple entitlement.");
  if (!Array.isArray(profiledApple) || !profiledApple.includes("Default")) fail("embedded provisioning profile is missing Sign in with Apple.");

  console.log(`[ios:apple-signin:verify] PASS ${path.basename(ipaPath)} is distribution signed with Sign in with Apple.`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
