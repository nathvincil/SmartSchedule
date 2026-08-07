#!/usr/bin/env node

import { access, readFile, readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_APP_ID = "com.getfasti.app";
const EXPECTED_APP_GROUP = "group.com.getfasti.app";
const EXPECTED_URL_SCHEME = "fasti";
const EXPECTED_MARKETING_VERSION = "1.7.3";
const EXPECTED_IOS_BUILD_NUMBER = "57";
const EXPECTED_ANDROID_BUILD_NUMBER = "54";
const EXPECTED_PLAY_SIGNING_SHA256 = "11:9C:ED:FE:38:6E:E8:F7:D4:D7:F7:63:F1:22:EA:98:83:F3:8C:F0:40:96:55:4E:54:6F:80:13:FD:82:9E:83";
const EXPECTED_APP_LINK_HOSTS = ["getfasti.com", "www.getfasti.com"];
const EXPECTED_APP_LINK_PATHS = ["/p/", "/g/", "/s/"];
const REQUIRED_USER_DEFAULTS_REASONS = ["CA92.1", "1C8F.1"];
const VALID_PLATFORMS = new Set(["all", "ios", "android"]);
const REQUIRED_IOS_PRIVACY_STRINGS = {
  NSLocationWhenInUseUsageDescription: "current-location commute estimates",
  NSLocationAlwaysAndWhenInUseUsageDescription: "location APIs referenced by the iOS geolocation framework",
};

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function cleanEnvValue(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

function envValue(env, name) {
  return cleanEnvValue(env[name]) || cleanEnvValue(process.env[name]);
}

function isEnabled(value) {
  const clean = cleanEnvValue(value).toLowerCase();
  return clean === "1" || clean === "true" || clean === "yes";
}

function isWeakSecret(value, minLength = 24) {
  const clean = cleanEnvValue(value);
  return (
    clean.length < minLength ||
    /^(changeme|change-me|todo|test|testing|secret|password|example|demo|dev|local)$/i.test(clean) ||
    /^0+$/.test(clean)
  );
}

function urlOrigin(value) {
  const clean = cleanEnvValue(value);
  if (!clean) return "";
  try {
    return new URL(clean).origin;
  } catch {
    return "";
  }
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

function targetPlatform() {
  const arg = process.argv.find((value) => value.startsWith("--platform="));
  return cleanEnvValue(arg?.split("=")[1] || process.env.RELEASE_PLATFORM || "all").toLowerCase();
}

function extractPlistValue(plist, key) {
  const match = plist.match(new RegExp(`<key>${key}<\\/key>\\s*<string>([^<]+)<\\/string>`));
  return match?.[1]?.trim() || "";
}

async function main() {
  const env = await loadEnv("production");
  const errors = [];
  const warnings = [];
  const platform = targetPlatform();
  if (!VALID_PLATFORMS.has(platform)) {
    errors.push("`--platform` must be one of `all`, `ios`, or `android`.");
  }
  const checkIos = platform !== "android";
  const checkAndroid = platform !== "ios";

  const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  if (packageJson.version !== EXPECTED_MARKETING_VERSION) {
    errors.push(`package.json version is \`${packageJson.version || "missing"}\`, expected \`${EXPECTED_MARKETING_VERSION}\`.`);
  }
  const packageLock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
  const lockVersions = [packageLock.version, packageLock.packages?.[""]?.version];
  if (lockVersions.some((version) => version !== EXPECTED_MARKETING_VERSION)) {
    errors.push(`package-lock.json root versions must both be \`${EXPECTED_MARKETING_VERSION}\` (found ${lockVersions.map((version) => version || "missing").join(", ")}).`);
  }

  const debugTiers = envValue(env, "VITE_DEBUG_TIERS");
  if (isEnabled(debugTiers)) {
    errors.push("`VITE_DEBUG_TIERS=true` is still enabled in production env.");
  }
  const debugBilling = envValue(env, "VITE_DEBUG_BILLING");
  if (isEnabled(debugBilling)) {
    errors.push("`VITE_DEBUG_BILLING=true` would expose RevenueCat diagnostics in production.");
  }

  const allowTestStore = envValue(env, "VITE_REVENUECAT_ALLOW_TEST_STORE");
  if (isEnabled(allowTestStore)) {
    errors.push("`VITE_REVENUECAT_ALLOW_TEST_STORE=true` must be off for release.");
  }

  const iosKey = envValue(env, "VITE_REVENUECAT_IOS_KEY");
  if (checkIos && !/^appl_[A-Za-z0-9]+$/.test(iosKey)) {
    errors.push("`VITE_REVENUECAT_IOS_KEY` must be a real iOS public SDK key (`appl_...`).");
  }

  const androidKey = envValue(env, "VITE_REVENUECAT_ANDROID_KEY");
  if (checkAndroid && !/^goog_[A-Za-z0-9]+$/.test(androidKey)) {
    errors.push("`VITE_REVENUECAT_ANDROID_KEY` must be a real Android public SDK key (`goog_...`).");
  }

  const revenueCatSecret = envValue(env, "REVENUECAT_SECRET_API_KEY");
  if ((checkIos || checkAndroid) && !revenueCatSecret) {
    warnings.push("`REVENUECAT_SECRET_API_KEY` is unset; paid users need Firebase entitlement claims or they will receive the secure Free API quota.");
  } else if (/^(appl_|goog_|test_)/.test(revenueCatSecret)) {
    errors.push("`REVENUECAT_SECRET_API_KEY` must be a server secret key, not a public RevenueCat SDK key.");
  }
  if ((checkIos || checkAndroid) && !envValue(env, "REVENUECAT_WEBHOOK_SECRET")) {
    warnings.push("`REVENUECAT_WEBHOOK_SECRET` is unset; partner revenue-share dashboards will not update from RevenueCat webhooks until configured.");
  }

  const appKey = envValue(env, "APP_API_KEY");
  const viteAppKey = envValue(env, "VITE_APP_API_KEY");
  const effectiveViteAppKey = viteAppKey || appKey;
  if (!appKey || !effectiveViteAppKey) {
    errors.push("Missing shared app/API key (`APP_API_KEY` on the server and `VITE_APP_API_KEY` in the app build, or APP_API_KEY so the build can mirror it).");
  } else if (isWeakSecret(appKey, 32) || isWeakSecret(effectiveViteAppKey, 32)) {
    errors.push("`APP_API_KEY` / effective `VITE_APP_API_KEY` must be a high-entropy secret-like value (32+ chars, not a placeholder).");
  }
  if (appKey && viteAppKey && appKey !== viteAppKey) {
    errors.push("`APP_API_KEY` and `VITE_APP_API_KEY` differ; the app build will be rejected by the API.");
  }
  if (isEnabled(envValue(env, "ALLOW_UNAUTHENTICATED_API"))) {
    errors.push("`ALLOW_UNAUTHENTICATED_API` is enabled; protected API routes would fail open.");
  }
  if (isEnabled(envValue(env, "TRUST_CLIENT_INSTALL_ID"))) {
    errors.push("`TRUST_CLIENT_INSTALL_ID` is enabled; production quota enforcement must not trust client-controlled install ids.");
  }
  if (isEnabled(envValue(env, "ALLOW_IN_MEMORY_QUOTA_FALLBACK"))) {
    errors.push("`ALLOW_IN_MEMORY_QUOTA_FALLBACK` is enabled; production quotas must fail closed without durable Firestore counters.");
  }
  const nativeApiBase = envValue(env, "VITE_API_BASE");
  if ((checkIos || checkAndroid) && (!nativeApiBase || !nativeApiBase.startsWith("https://"))) {
    errors.push("`VITE_API_BASE` must be set to the deployed HTTPS API URL before building a native release.");
  }
  const overrideKey = envValue(env, "SERVER_TIER_OVERRIDE_KEY");
  if (overrideKey && isWeakSecret(overrideKey, 32)) {
    errors.push("`SERVER_TIER_OVERRIDE_KEY`, when set, must be a high-entropy 32+ character secret.");
  }

  const mapsKey = envValue(env, "GOOGLE_MAPS_API_KEY");
  if (!mapsKey) {
    warnings.push("`GOOGLE_MAPS_API_KEY` is unset, so live traffic directions stay disabled.");
  }
  if (envValue(env, "VITE_GOOGLE_MAPS_API_KEY")) {
    errors.push("`VITE_GOOGLE_MAPS_API_KEY` must not be set; the Google Maps key belongs on the API server only.");
  }

  const webBilling = envValue(env, "WEB_BILLING") || envValue(env, "VITE_WEB_BILLING");
  const squareConfigured = [
    "SQUARE_ACCESS_TOKEN",
    "SQUARE_PLAN_PLUS_MONTHLY",
    "SQUARE_PLAN_PLUS_YEARLY",
    "SQUARE_PLAN_PRO_MONTHLY",
    "SQUARE_PLAN_PRO_YEARLY",
  ].some((name) => envValue(env, name));
  if (webBilling && webBilling !== "square") {
    errors.push("`WEB_BILLING` / `VITE_WEB_BILLING` must be blank or `square`.");
  }
  if (webBilling === "square") {
    errors.push("Square web billing cannot be enabled for release until an entitlement webhook/app unlock path is implemented.");
    const requiredSquare = [
      "SQUARE_ACCESS_TOKEN",
      "SQUARE_PLAN_PLUS_MONTHLY",
      "SQUARE_PLAN_PLUS_YEARLY",
      "SQUARE_PLAN_PRO_MONTHLY",
      "SQUARE_PLAN_PRO_YEARLY",
    ];
    for (const name of requiredSquare) {
      if (!envValue(env, name)) errors.push(`Web billing is enabled but \`${name}\` is missing.`);
    }
    const squareEnv = envValue(env, "SQUARE_ENVIRONMENT") || "sandbox";
    if (!["sandbox", "production"].includes(squareEnv)) {
      errors.push("`SQUARE_ENVIRONMENT` must be `sandbox` or `production`.");
    }
    if (squareEnv !== "production") {
      warnings.push("Square web billing is enabled with `SQUARE_ENVIRONMENT` not set to `production`.");
    }
    const redirect = envValue(env, "SQUARE_CHECKOUT_REDIRECT_URL");
    const redirectOrigin = urlOrigin(redirect);
    const webOrigins = (envValue(env, "WEB_ORIGINS") || "https://getfasti.com,https://www.getfasti.com")
      .split(",")
      .map((origin) => urlOrigin(origin) || cleanEnvValue(origin).replace(/\/$/, ""))
      .filter(Boolean);
    if (!redirectOrigin || !redirect.startsWith("https://")) {
      errors.push("`SQUARE_CHECKOUT_REDIRECT_URL` must be a valid HTTPS URL for release.");
    } else if (!webOrigins.includes(redirectOrigin)) {
      errors.push("`SQUARE_CHECKOUT_REDIRECT_URL` origin must be listed in `WEB_ORIGINS`.");
    }
  } else if (squareConfigured) {
    warnings.push("Square credentials/plan ids are present but web billing is not enabled with `WEB_BILLING=square` or `VITE_WEB_BILLING=square`.");
  }

  const rootFiles = await readdir(root);
  const sensitiveRoots = rootFiles.filter((name) =>
    /(^AuthKey_.*\.p8$)|(^SubscriptionKey_.*\.p8$)|(^.*\.(jks|keystore)$)|(^dev\.log$)|(^test-.*\.js$)|(^find_setState_loop.*\.cjs$)/.test(name),
  );
  if (sensitiveRoots.length) {
    errors.push(`Move root-level secrets and scratch files out of the repo root: ${sensitiveRoots.join(", ")}`);
  }

  const userFacingCopyFiles = [
    path.join(root, "src", "lib", "i18n.ts"),
    path.join(root, "src", "lib", "billing.ts"),
  ];
  const userFacingCopy = (await Promise.all(userFacingCopyFiles.map((file) => readFile(file, "utf8")))).join("\n");
  const nativeUnsafeCopy = [
    /local testing/i,
    /npm run dev/i,
    /the import server is offline/i,
    /api server/i,
    /server tourne/i,
    /servidor est[áa] activo/i,
    /servidor est[áa] ativo/i,
  ].filter((pattern) => pattern.test(userFacingCopy));
  if ((checkIos || checkAndroid) && nativeUnsafeCopy.length) {
    errors.push("User-facing i18n still contains local/dev-server import copy; native release messages must be production-safe.");
  }

  const firebaseJsonPath = path.join(root, "firebase.json");
  if (await exists(firebaseJsonPath)) {
    const firebaseJson = JSON.parse(await readFile(firebaseJsonPath, "utf8"));
    const hostingHeaders = Array.isArray(firebaseJson?.hosting?.headers) ? firebaseJson.hosting.headers : [];
    const cspHeader = hostingHeaders
      .flatMap((entry) => Array.isArray(entry?.headers) ? entry.headers : [])
      .find((header) => String(header?.key || "").toLowerCase() === "content-security-policy");
    const csp = String(cspHeader?.value || "");
    const requiredWebConnect = [
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
      "https://*.googleapis.com",
      "https://api.open-meteo.com",
      "https://geocoding-api.open-meteo.com",
      "https://*.firebaseio.com",
      "wss://*.firebaseio.com",
    ];
    for (const endpoint of requiredWebConnect) {
      if (!csp.includes(endpoint)) {
        errors.push(`Hosting CSP connect-src is missing \`${endpoint}\`; web auth/cloud sync can appear offline.`);
      }
    }
  } else {
    errors.push("Missing `firebase.json`.");
  }

  const iosFirebasePath = path.join(root, "ios", "App", "App", "GoogleService-Info.plist");
  let iosFirebaseProject = "";
  if (checkIos && await exists(iosFirebasePath)) {
    const plist = await readFile(iosFirebasePath, "utf8");
    const bundleId = extractPlistValue(plist, "BUNDLE_ID");
    if (bundleId !== EXPECTED_APP_ID) {
      errors.push(`iOS Firebase plist BUNDLE_ID is \`${bundleId || "missing"}\`, expected \`${EXPECTED_APP_ID}\`.`);
    }
    const reversedClientId = extractPlistValue(plist, "REVERSED_CLIENT_ID");
    if (!reversedClientId) warnings.push("iOS Firebase plist is missing `REVERSED_CLIENT_ID`.");
    iosFirebaseProject = extractPlistValue(plist, "PROJECT_ID");
  } else if (checkIos) {
    errors.push("Missing `ios/App/App/GoogleService-Info.plist`.");
  }

  const androidFirebasePath = path.join(root, "android", "app", "google-services.json");
  let androidFirebaseProject = "";
  if (checkAndroid && await exists(androidFirebasePath)) {
    const json = JSON.parse(await readFile(androidFirebasePath, "utf8"));
    const hasClient = Array.isArray(json.client) && json.client.some((client) => client?.client_info?.android_client_info?.package_name === EXPECTED_APP_ID);
    if (!hasClient) {
      errors.push(`Android Firebase config does not include package \`${EXPECTED_APP_ID}\`.`);
    }
    androidFirebaseProject = cleanEnvValue(json?.project_info?.project_id);
  } else if (checkAndroid) {
    errors.push("Missing `android/app/google-services.json`.");
  }

  const serverFirebaseProject = envValue(env, "FIREBASE_PROJECT_ID") || envValue(env, "GOOGLE_CLOUD_PROJECT");
  const clientFirebaseProject = envValue(env, "VITE_FIREBASE_PROJECT_ID");
  if (clientFirebaseProject && serverFirebaseProject && clientFirebaseProject !== serverFirebaseProject) {
    errors.push("`VITE_FIREBASE_PROJECT_ID` and server `FIREBASE_PROJECT_ID` / `GOOGLE_CLOUD_PROJECT` differ; portal auth tokens may verify against the wrong project.");
  }
  for (const [label, projectId] of [["iOS Firebase plist", iosFirebaseProject], ["Android Firebase config", androidFirebaseProject]]) {
    if (clientFirebaseProject && projectId && projectId !== clientFirebaseProject) {
      errors.push(`${label} PROJECT_ID is \`${projectId}\`, expected \`${clientFirebaseProject}\`.`);
    }
  }

  const entitlementsPath = path.join(root, "ios", "App", "App", "App.entitlements");
  if (checkIos && await exists(entitlementsPath)) {
    const entitlements = await readFile(entitlementsPath, "utf8");
    if (!entitlements.includes("com.apple.developer.applesignin")) {
      errors.push("iOS entitlements are missing `com.apple.developer.applesignin`.");
    }
    if (!entitlements.includes(EXPECTED_APP_GROUP)) {
      errors.push(`iOS entitlements are missing app group \`${EXPECTED_APP_GROUP}\`.`);
    }
  } else if (checkIos) {
    errors.push("Missing `ios/App/App/App.entitlements`.");
  }

  const iosInfoPath = path.join(root, "ios", "App", "App", "Info.plist");
  if (checkIos && await exists(iosInfoPath)) {
    const infoPlist = await readFile(iosInfoPath, "utf8");
    if (!infoPlist.includes(`<string>${EXPECTED_URL_SCHEME}</string>`)) {
      errors.push(`iOS Info.plist is missing the \`${EXPECTED_URL_SCHEME}://\` URL scheme for app deep links.`);
    }
    for (const [key, reason] of Object.entries(REQUIRED_IOS_PRIVACY_STRINGS)) {
      if (!extractPlistValue(infoPlist, key)) {
        errors.push(`iOS Info.plist is missing \`${key}\` for ${reason}.`);
      }
    }
    const marketingVersion = extractPlistValue(infoPlist, "CFBundleShortVersionString");
    const buildNumber = extractPlistValue(infoPlist, "CFBundleVersion");
    if (marketingVersion !== EXPECTED_MARKETING_VERSION || buildNumber !== EXPECTED_IOS_BUILD_NUMBER) {
      errors.push(`iOS Info.plist version is \`${marketingVersion || "missing"} (${buildNumber || "missing"})\`, expected \`${EXPECTED_MARKETING_VERSION} (${EXPECTED_IOS_BUILD_NUMBER})\`.`);
    }
  } else if (checkIos) {
    errors.push("Missing `ios/App/App/Info.plist`.");
  }

  const iosProjectPath = path.join(root, "ios", "App", "App.xcodeproj", "project.pbxproj");
  if (checkIos && await exists(iosProjectPath)) {
    const project = await readFile(iosProjectPath, "utf8");
    if (!/com\.apple\.SignInWithApple\s*=\s*\{\s*enabled\s*=\s*1;\s*\};/.test(project)) {
      errors.push("Xcode target must enable the Sign in with Apple capability, not only declare its entitlement file.");
    }
    for (const [setting, expected] of [
      ["MARKETING_VERSION", EXPECTED_MARKETING_VERSION],
      ["CURRENT_PROJECT_VERSION", EXPECTED_IOS_BUILD_NUMBER],
    ]) {
      const values = [...project.matchAll(new RegExp(`\\b${setting}\\s*=\\s*([^;]+);`, "g"))]
        .map((match) => match[1].trim());
      if (values.length < 2 || values.some((value) => value !== expected)) {
        errors.push(`Xcode ${setting} must be \`${expected}\` in every app configuration (found ${values.join(", ") || "none"}).`);
      }
    }
    if (!project.includes("PrivacyInfo.xcprivacy in Resources")) {
      errors.push("Xcode app target resources are missing `PrivacyInfo.xcprivacy`.");
    }
  } else if (checkIos) {
    errors.push("Missing `ios/App/App.xcodeproj/project.pbxproj`.");
  }

  const privacyManifestPath = path.join(root, "ios", "App", "App", "PrivacyInfo.xcprivacy");
  if (checkIos && await exists(privacyManifestPath)) {
    const privacyManifest = await readFile(privacyManifestPath, "utf8");
    if (!privacyManifest.includes("NSPrivacyAccessedAPICategoryUserDefaults")) {
      errors.push("iOS app privacy manifest is missing the UserDefaults required-reason API category.");
    }
    for (const reason of REQUIRED_USER_DEFAULTS_REASONS) {
      if (!privacyManifest.includes(`<string>${reason}</string>`)) {
        errors.push(`iOS app privacy manifest is missing UserDefaults reason \`${reason}\`.`);
      }
    }
  } else if (checkIos) {
    errors.push("Missing `ios/App/App/PrivacyInfo.xcprivacy`.");
  }

  const androidManifestPath = path.join(root, "android", "app", "src", "main", "AndroidManifest.xml");
  if (checkAndroid && await exists(androidManifestPath)) {
    const manifest = await readFile(androidManifestPath, "utf8");
    if (!manifest.includes(`android:scheme="${EXPECTED_URL_SCHEME}"`) || !manifest.includes("android.intent.action.VIEW")) {
      errors.push(`AndroidManifest.xml is missing the \`${EXPECTED_URL_SCHEME}://\` VIEW intent filter for app deep links.`);
    }
    if (!manifest.includes("androidx.work.impl.foreground.SystemForegroundService") || !manifest.includes('android:foregroundServiceType="dataSync"')) {
      errors.push("AndroidManifest.xml must declare WorkManager's dataSync foreground service type for background schedule imports.");
    }
    if (!manifest.includes('android:autoVerify="true"')) {
      errors.push("AndroidManifest.xml must enable Android App Link verification for shared schedule URLs.");
    }
    for (const host of EXPECTED_APP_LINK_HOSTS) {
      for (const route of EXPECTED_APP_LINK_PATHS) {
        if (!manifest.includes(`android:host="${host}" android:pathPrefix="${route}"`)) {
          errors.push(`AndroidManifest.xml is missing the verified App Link route https://${host}${route}...`);
        }
      }
    }
  } else if (checkAndroid) {
    errors.push("Missing `android/app/src/main/AndroidManifest.xml`.");
  }

  if (checkAndroid) {
    const assetLinksPath = path.join(root, "web", ".well-known", "assetlinks.json");
    if (!(await exists(assetLinksPath))) {
      errors.push("Missing web/.well-known/assetlinks.json for verified Android App Links.");
    } else {
      try {
        const statements = JSON.parse(await readFile(assetLinksPath, "utf8"));
        const hasPlaySigningStatement = Array.isArray(statements) && statements.some((statement) => {
          const relation = Array.isArray(statement?.relation) ? statement.relation : [];
          const target = statement?.target || {};
          const fingerprints = Array.isArray(target.sha256_cert_fingerprints) ? target.sha256_cert_fingerprints : [];
          return relation.includes("delegate_permission/common.handle_all_urls")
            && target.namespace === "android_app"
            && target.package_name === EXPECTED_APP_ID
            && fingerprints.some((fingerprint) => fingerprint.replace(/[^a-fA-F0-9]/g, "").toUpperCase() === EXPECTED_PLAY_SIGNING_SHA256.replace(/[^a-fA-F0-9]/g, "").toUpperCase());
        });
        if (!hasPlaySigningStatement) {
          errors.push("web/.well-known/assetlinks.json must authorize com.getfasti.app with the Google Play app-signing SHA-256 certificate.");
        }
      } catch {
        errors.push("web/.well-known/assetlinks.json must contain valid JSON.");
      }
    }
  }

  const androidBuildPath = path.join(root, "android", "app", "build.gradle");
  if (checkAndroid && await exists(androidBuildPath)) {
    const androidBuild = await readFile(androidBuildPath, "utf8");
    const versionCode = androidBuild.match(/\bversionCode\s+(\d+)/)?.[1] || "";
    const versionName = androidBuild.match(/\bversionName\s+["']([^"']+)["']/)?.[1] || "";
    if (versionName !== EXPECTED_MARKETING_VERSION || versionCode !== EXPECTED_ANDROID_BUILD_NUMBER) {
      errors.push(`Android version is \`${versionName || "missing"} (${versionCode || "missing"})\`, expected \`${EXPECTED_MARKETING_VERSION} (${EXPECTED_ANDROID_BUILD_NUMBER})\`.`);
    }
  } else if (checkAndroid) {
    errors.push("Missing `android/app/build.gradle`.");
  }

  if (checkAndroid) {
    const androidAuthCheck = spawnSync(process.execPath, [path.join(root, "scripts", "android-auth-preflight.mjs")], {
      cwd: root,
      encoding: "utf8",
      env: process.env,
    });
    if ((androidAuthCheck.status ?? 1) !== 0) {
      errors.push(`Android Google sign-in preflight failed: ${(androidAuthCheck.stderr || androidAuthCheck.stdout || "unknown error").trim()}`);
    }
    const androidRunner = await readFile(path.join(root, "scripts", "run-android-gradle.mjs"), "utf8");
    if (!androidRunner.includes('cleanArgs.push("--reset-gradle")')) {
      errors.push("Android release builds must purge Gradle intermediates before packaging.");
    }
  }

  const settingsScreen = await readFile(path.join(root, "src", "screens", "SettingsScreen.tsx"), "utf8");
  if (!settingsScreen.includes(`|| "${EXPECTED_MARKETING_VERSION}"`)) {
    errors.push(`Settings version fallback must be \`${EXPECTED_MARKETING_VERSION}\`.`);
  }

  const iosSubmitScript = await readFile(path.join(root, "scripts", "submit-ios-review.mjs"), "utf8");
  if (!iosSubmitScript.includes(`IOS_VERSION_STRING || "${EXPECTED_MARKETING_VERSION}"`)
      || !iosSubmitScript.includes(`IOS_BUILD_NUMBER || "${EXPECTED_IOS_BUILD_NUMBER}"`)) {
    errors.push(`iOS review submission defaults must be \`${EXPECTED_MARKETING_VERSION} (${EXPECTED_IOS_BUILD_NUMBER})\`.`);
  }
  if (!(await exists(path.join(root, "scripts", "archive-ios.mjs")))
      || !(await exists(path.join(root, "ios", "ExportOptions-AppStore.plist")))
      || !(await exists(path.join(root, "ios", "App", "App.xcworkspace")))) {
    errors.push("iOS release preparation must include the archive/export script, App Store export options, and the CocoaPods workspace.");
  }

  const feedbackAdminKey = envValue(env, "FEEDBACK_ADMIN_KEY") || envValue(env, "ADMIN_VIEW_KEY");
  if (!feedbackAdminKey) {
    warnings.push("`FEEDBACK_ADMIN_KEY` is not set; the admin feedback inbox will stay disabled until deploy-time config adds it.");
  } else if (isWeakSecret(feedbackAdminKey, 32)) {
    errors.push("`FEEDBACK_ADMIN_KEY` / `ADMIN_VIEW_KEY` must be a high-entropy 32+ character secret.");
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
