#!/usr/bin/env node

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_APP_ID = "com.getfasti.app";
const EXPECTED_APP_GROUP = "group.com.getfasti.app";

async function exists(target) {
  try {
    await readFile(target);
    return true;
  } catch {
    return false;
  }
}

function cleanEnvValue(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

async function loadEnv(mode = "production") {
  const files = [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`];
  const env = {};
  for (const file of files) {
    const fullPath = path.join(root, file);
    if (!(await exists(fullPath))) continue;
    Object.assign(env, dotenv.parse(await readFile(fullPath, "utf8")));
  }
  return env;
}

function extractPlistValue(plist, key) {
  const match = plist.match(new RegExp(`<key>${key}<\\/key>\\s*<string>([^<]+)<\\/string>`));
  return match?.[1]?.trim() || "";
}

async function main() {
  const env = await loadEnv("production");
  const errors = [];
  const warnings = [];

  const debugTiers = cleanEnvValue(env.VITE_DEBUG_TIERS);
  if (debugTiers === "true") {
    errors.push("`VITE_DEBUG_TIERS=true` is still enabled in production env.");
  }

  const allowTestStore = cleanEnvValue(env.VITE_REVENUECAT_ALLOW_TEST_STORE);
  if (allowTestStore === "true") {
    errors.push("`VITE_REVENUECAT_ALLOW_TEST_STORE=true` must be off for release.");
  }

  const iosKey = cleanEnvValue(env.VITE_REVENUECAT_IOS_KEY);
  if (!/^appl_[A-Za-z0-9]+$/.test(iosKey)) {
    errors.push("`VITE_REVENUECAT_IOS_KEY` must be a real iOS public SDK key (`appl_...`).");
  }

  const androidKey = cleanEnvValue(env.VITE_REVENUECAT_ANDROID_KEY);
  if (!/^goog_[A-Za-z0-9]+$/.test(androidKey)) {
    errors.push("`VITE_REVENUECAT_ANDROID_KEY` must be a real Android public SDK key (`goog_...`).");
  }

  const appKey = cleanEnvValue(env.VITE_APP_API_KEY || process.env.APP_API_KEY);
  if (!appKey) {
    errors.push("Missing shared app/API key (`VITE_APP_API_KEY` or `APP_API_KEY`).");
  }

  const mapsKey = cleanEnvValue(env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY);
  if (!mapsKey) {
    warnings.push("`GOOGLE_MAPS_API_KEY` is unset, so live traffic directions stay disabled.");
  }

  const rootFiles = await readdir(root);
  const sensitiveRoots = rootFiles.filter((name) =>
    /(^AuthKey_.*\.p8$)|(^SubscriptionKey_.*\.p8$)|(^.*\.(jks|keystore)$)|(^dev\.log$)|(^test-.*\.js$)|(^find_setState_loop.*\.cjs$)/.test(name),
  );
  if (sensitiveRoots.length) {
    errors.push(`Move root-level secrets and scratch files out of the repo root: ${sensitiveRoots.join(", ")}`);
  }

  const iosFirebasePath = path.join(root, "ios", "App", "App", "GoogleService-Info.plist");
  if (await exists(iosFirebasePath)) {
    const plist = await readFile(iosFirebasePath, "utf8");
    const bundleId = extractPlistValue(plist, "BUNDLE_ID");
    if (bundleId !== EXPECTED_APP_ID) {
      errors.push(`iOS Firebase plist BUNDLE_ID is \`${bundleId || "missing"}\`, expected \`${EXPECTED_APP_ID}\`.`);
    }
    const reversedClientId = extractPlistValue(plist, "REVERSED_CLIENT_ID");
    if (!reversedClientId) warnings.push("iOS Firebase plist is missing `REVERSED_CLIENT_ID`.");
  } else {
    errors.push("Missing `ios/App/App/GoogleService-Info.plist`.");
  }

  const androidFirebasePath = path.join(root, "android", "app", "google-services.json");
  if (await exists(androidFirebasePath)) {
    const json = JSON.parse(await readFile(androidFirebasePath, "utf8"));
    const hasClient = Array.isArray(json.client) && json.client.some((client) => client?.client_info?.android_client_info?.package_name === EXPECTED_APP_ID);
    if (!hasClient) {
      errors.push(`Android Firebase config does not include package \`${EXPECTED_APP_ID}\`.`);
    }
  } else {
    errors.push("Missing `android/app/google-services.json`.");
  }

  const entitlementsPath = path.join(root, "ios", "App", "App", "App.entitlements");
  if (await exists(entitlementsPath)) {
    const entitlements = await readFile(entitlementsPath, "utf8");
    if (!entitlements.includes("com.apple.developer.applesignin")) {
      errors.push("iOS entitlements are missing `com.apple.developer.applesignin`.");
    }
    if (!entitlements.includes(EXPECTED_APP_GROUP)) {
      errors.push(`iOS entitlements are missing app group \`${EXPECTED_APP_GROUP}\`.`);
    }
  } else {
    errors.push("Missing `ios/App/App/App.entitlements`.");
  }

  if (!cleanEnvValue(process.env.FEEDBACK_ADMIN_KEY)) {
    warnings.push("`FEEDBACK_ADMIN_KEY` is not set in this shell; the admin feedback inbox will stay disabled until deploy-time config adds it.");
  }

  if (errors.length) {
    console.error("release-preflight: FAIL");
    for (const error of errors) console.error(`- ${error}`);
    if (warnings.length) {
      console.error("release-preflight: warnings");
      for (const warning of warnings) console.error(`- ${warning}`);
    }
    process.exit(1);
  }

  console.log("release-preflight: PASS");
  for (const warning of warnings) console.log(`- warning: ${warning}`);
}

main().catch((error) => {
  console.error("release-preflight: ERROR");
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
