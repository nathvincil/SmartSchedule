#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Keep Node alive while a Play API fetch is in flight. Some Node/undici builds
// otherwise allow an unresolved request to end the process before it reports.
const keepAlive = setInterval(() => {}, 1_000);
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const arg = process.argv[index];
  if (!arg.startsWith("--")) continue;
  const key = arg.slice(2);
  const next = process.argv[index + 1];
  if (next && !next.startsWith("--")) {
    args.set(key, next);
    index += 1;
  } else {
    args.set(key, "true");
  }
}

if (args.has("help")) {
  console.log("Usage: node scripts/upload-android-play.mjs [--track internal|alpha|beta|production] [--status draft|inProgress|halted|completed] [--skip-upload]");
  process.exit(0);
}

clearInterval(keepAlive);

const packageName = args.get("package") || process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const androidBuildGradle = fs.readFileSync(path.join(root, "android", "app", "build.gradle"), "utf8");
const sourceVersionName = androidBuildGradle.match(/\bversionName\s+["']([^"']+)["']/)?.[1];
const sourceVersionCode = androidBuildGradle.match(/\bversionCode\s+(\d+)/)?.[1];
const versionName = args.get("version") || process.env.ANDROID_VERSION_NAME || sourceVersionName;
const versionCode = args.get("version-code") || process.env.ANDROID_VERSION_CODE || sourceVersionCode;
if (!versionName || !versionCode) throw new Error("Android versionName/versionCode are missing from android/app/build.gradle.");
const track = args.get("track") || process.env.GOOGLE_PLAY_TRACK || "internal";
const status = args.get("status") || process.env.GOOGLE_PLAY_RELEASE_STATUS || "completed";
const skipUpload = args.get("skip-upload") === "true";
const skipTrialVerify = args.get("skip-trial-verify") === "true";
const aabPath = path.resolve(args.get("aab") || process.env.ANDROID_AAB_PATH || path.join(root, "android", "app", "build", "outputs", "bundle", "release", "app-release.aab"));
const keyFile = path.resolve(args.get("key-file") || process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
const releaseNotes = args.get("release-notes")
  || process.env.GOOGLE_PLAY_RELEASE_NOTES
  || "Stay on top of every course with guided study reviews and flashcards from your syllabus, notes, and exercise book. Explore Fasti through interactive previews, browse course materials by semester, and get clearer prompts to prepare for class. This release also improves calendar sync reliability, Pomodoro controls, home-screen widgets, and account sync.";

if (!fs.existsSync(keyFile)) throw new Error(`Google Play service account not found: ${keyFile}`);
if (!skipUpload && !fs.existsSync(aabPath)) throw new Error(`Android App Bundle not found: ${aabPath}`);
if (!/^\d+$/.test(versionCode)) throw new Error(`Invalid Android version code: ${versionCode}`);
if (!new Set(["draft", "inProgress", "halted", "completed"]).has(status)) throw new Error(`Invalid Play release status: ${status}`);

console.log("[upload:play] verifying Google sign-in against the Play app-signing certificate");
const authCheck = spawnSync(process.execPath, [path.join(root, "scripts", "android-auth-preflight.mjs")], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
if ((authCheck.status ?? 1) !== 0) throw new Error("Android Google sign-in preflight failed; release was not uploaded.");

if (!skipTrialVerify) {
  console.log("[upload:play] verifying Android trial offers before release");
  const trialCheck = spawnSync(process.execPath, [path.join(root, "scripts", "setup-android-trials.mjs"), "--verify"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      ANDROID_PACKAGE_NAME: packageName,
      GOOGLE_PLAY_SERVICE_ACCOUNT_PATH: keyFile,
    },
  });
  if ((trialCheck.status ?? 1) !== 0) throw new Error("Android trial-offer verification failed; release was not uploaded.");
}

const auth = new GoogleAuth({
  keyFile,
  scopes: ["https://www.googleapis.com/auth/androidpublisher"],
});
const authClient = await auth.getClient();
const tokenResult = await authClient.getAccessToken();
const accessToken = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
if (!accessToken) throw new Error("Google Play service account did not issue an access token.");

const apiBase = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`;
const authHeaders = { Authorization: `Bearer ${accessToken}` };

async function responseBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function request(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...authHeaders,
      ...(init.body && !(init.body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const body = await responseBody(response);
  if (!response.ok) {
    const error = new Error(`${init.method || "GET"} ${url} failed with ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

async function requestWithTransientRetry(url, init = {}, attempts = 4) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await request(url, init);
    } catch (error) {
      const retryable = error?.status === 429 || (error?.status >= 500 && error?.status < 600);
      if (!retryable || attempt === attempts) throw error;
      const delayMs = 1_000 * (2 ** (attempt - 1));
      console.warn(`[upload:play] transient ${error.status}; retrying commit in ${delayMs / 1_000}s (${attempt}/${attempts - 1})`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

const edit = await request(`${apiBase}/edits`, { method: "POST", body: "{}" });
const editId = edit?.id;
if (!editId) throw new Error("Google Play created an edit without an id.");
let committed = false;

try {
  if (!skipUpload) {
    console.log(`[upload:play] uploading ${path.relative(root, aabPath)} as ${packageName} ${versionName} (${versionCode})`);
    const bundle = await request(
      `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/bundles?uploadType=media`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Uint8Array(fs.readFileSync(aabPath)),
      },
    );
    if (String(bundle?.versionCode || "") !== versionCode) {
      throw new Error(`Google Play reported version code ${bundle?.versionCode || "missing"}, expected ${versionCode}.`);
    }
  }

  console.log(`[upload:play] setting ${track} track to ${versionName} (${versionCode}) status=${status}`);
  await request(`${apiBase}/edits/${encodeURIComponent(editId)}/tracks/${encodeURIComponent(track)}`, {
    method: "PUT",
    body: JSON.stringify({
      track,
      releases: [{
        name: `${versionName} (${versionCode})`,
        status,
        versionCodes: [versionCode],
        releaseNotes: [{ language: "en-US", text: releaseNotes }],
      }],
    }),
  });

  console.log("[upload:play] validating edit");
  await request(`${apiBase}/edits/${encodeURIComponent(editId)}:validate`, { method: "POST", body: "{}" });
  console.log("[upload:play] committing edit and sending changes for review");
  const result = await requestWithTransientRetry(`${apiBase}/edits/${encodeURIComponent(editId)}:commit?changesNotSentForReview=false`, { method: "POST", body: "{}" });
  committed = true;
  console.log(`[upload:play] committed edit ${result?.id || editId} on ${track}`);
} catch (error) {
  console.error(`[upload:play] ${error.message}`);
  if (error.body) console.error(JSON.stringify(error.body, null, 2));
  throw error;
} finally {
  if (!committed) {
    try {
      await request(`${apiBase}/edits/${encodeURIComponent(editId)}`, { method: "DELETE" });
      console.log(`[upload:play] discarded uncommitted edit ${editId}`);
    } catch (cleanupError) {
      console.error(`[upload:play] could not discard edit ${editId}: ${cleanupError.message}`);
    }
  }
}

clearInterval(keepAlive);
