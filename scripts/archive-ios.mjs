#!/usr/bin/env node

import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = process.env.IOS_VERSION_STRING || "1.7.22";
const build = process.env.IOS_BUILD_NUMBER || "83";
const workspace = process.env.IOS_XCODE_WORKSPACE || path.join(root, "ios", "App", "App.xcworkspace");
const scheme = process.env.IOS_XCODE_SCHEME || "App";
const exportOptions = process.env.IOS_EXPORT_OPTIONS || path.join(root, "ios", "ExportOptions-AppStore.plist");
const archivePath = process.env.IOS_ARCHIVE_PATH || path.join(root, "ios", "build", `Fasti-${version}-build${build}.xcarchive`);
const exportPath = process.env.IOS_EXPORT_PATH || path.join(root, "ios", "build", `export-${version}-build${build}`);
const ipaPath = path.join(exportPath, "App.ipa");
const widgetProfileName = process.env.FASTI_IOS_APPSTORE_WIDGET_PROFILE || "Fasti Widgets App Store Profile";

function run(command, args) {
  console.log(`[ios:archive] ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

function runWithEnv(command, args, env) {
  console.log(`[ios:archive] ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}`);
}

function readPlistValue(plistPath, key) {
  const result = spawnSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, plistPath], {
    encoding: "utf8",
  });
  if (result.status !== 0) return "";
  return result.stdout.trim();
}

if (process.platform !== "darwin") throw new Error("iOS archive/export requires macOS with Xcode installed.");
if (!existsSync(workspace)) throw new Error(`Xcode workspace not found: ${workspace}`);
if (!existsSync(exportOptions)) throw new Error(`Export options not found: ${exportOptions}`);

run("node", [path.join(root, "scripts", "provision-ios-appstore.mjs")]);
runWithEnv("ruby", [path.join(root, "scripts", "configure-ios-widgets.rb")], {
  ...process.env,
  FASTI_IOS_APPSTORE_WIDGET_PROFILE: widgetProfileName,
});

mkdirSync(path.dirname(archivePath), { recursive: true });
mkdirSync(exportPath, { recursive: true });
rmSync(archivePath, { recursive: true, force: true });
rmSync(exportPath, { recursive: true, force: true });

run("xcodebuild", [
  "archive",
  "-workspace", workspace,
  "-scheme", scheme,
  "-configuration", "Release",
  "-destination", "generic/platform=iOS",
  "-archivePath", archivePath,
  "-allowProvisioningUpdates",
]);

if (!existsSync(path.join(archivePath, "Info.plist"))) {
  throw new Error(`Archive completed without an archive manifest: ${archivePath}`);
}

run("xcodebuild", [
  "-exportArchive",
  "-archivePath", archivePath,
  "-exportOptionsPlist", exportOptions,
  "-exportPath", exportPath,
  "-allowProvisioningUpdates",
]);

if (!existsSync(ipaPath)) throw new Error(`Export completed without an IPA: ${ipaPath}`);

const archiveApplicationInfo = path.join(archivePath, "Products", "Applications", "App.app", "Info.plist");
const archiveMetadata = {
  bundleId: readPlistValue(archiveApplicationInfo, "CFBundleIdentifier"),
  version: readPlistValue(archiveApplicationInfo, "CFBundleShortVersionString"),
  build: readPlistValue(archiveApplicationInfo, "CFBundleVersion"),
  minimumOSVersion: readPlistValue(archiveApplicationInfo, "MinimumOSVersion"),
};
const expectedBundleId = process.env.IOS_BUNDLE_ID || "com.getfasti.app";
if (archiveMetadata.bundleId !== expectedBundleId || archiveMetadata.version !== version || archiveMetadata.build !== build || archiveMetadata.minimumOSVersion !== "15.0") {
  throw new Error(
    `Archive metadata mismatch: expected ${expectedBundleId} ${version} (${build}) iOS 15.0, got ${archiveMetadata.bundleId || "?"} ${archiveMetadata.version || "?"} (${archiveMetadata.build || "?"}) iOS ${archiveMetadata.minimumOSVersion || "?"}.`,
  );
}

const ipaInfoPath = path.join(exportPath, ".App-Info.plist");
const ipaInfo = spawnSync("unzip", ["-p", ipaPath, "Payload/App.app/Info.plist"], { encoding: "buffer" });
if (ipaInfo.status !== 0 || !ipaInfo.stdout?.length) throw new Error(`Could not read exported IPA metadata: ${ipaPath}`);
writeFileSync(ipaInfoPath, ipaInfo.stdout);
const ipaMetadata = {
  bundleId: readPlistValue(ipaInfoPath, "CFBundleIdentifier"),
  version: readPlistValue(ipaInfoPath, "CFBundleShortVersionString"),
  build: readPlistValue(ipaInfoPath, "CFBundleVersion"),
  minimumOSVersion: readPlistValue(ipaInfoPath, "MinimumOSVersion"),
};
rmSync(ipaInfoPath, { force: true });
if (ipaMetadata.bundleId !== expectedBundleId || ipaMetadata.version !== version || ipaMetadata.build !== build || ipaMetadata.minimumOSVersion !== "15.0") {
  throw new Error(
    `IPA metadata mismatch: expected ${expectedBundleId} ${version} (${build}) iOS 15.0, got ${ipaMetadata.bundleId || "?"} ${ipaMetadata.version || "?"} (${ipaMetadata.build || "?"}) iOS ${ipaMetadata.minimumOSVersion || "?"}.`,
  );
}

console.log(`[ios:archive] ready: ${ipaPath}`);
console.log(`[ios:archive] upload with: IOS_IPA_PATH=${ipaPath} npm run ios:release:upload`);
