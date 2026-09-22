#!/usr/bin/env node
// Uploads the marketing/*-appstore-upload screenshot sets to App Store Connect for a
// given iOS version, in filename order (01..08), replacing any existing screenshots
// in each display-type set. Usage: node scripts/upload-ios-screenshots.mjs [version]
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
const bundleId = process.env.IOS_BUNDLE_ID || "com.getfasti.app";
const args = process.argv.slice(2);
const versionString = args.find((arg) => !arg.startsWith("--")) || process.env.IOS_VERSION_STRING;
const localeFilter = args.find((arg) => arg.startsWith("--locale="))?.slice("--locale=".length) || "";
const includeEnglish = args.includes("--include-english");
const checkOnly = args.includes("--check");
if (!versionString && !checkOnly) throw new Error("Pass the App Store version string, e.g. node scripts/upload-ios-screenshots.mjs 1.6.8");
let privateKey = "";
const apiBase = "https://api.appstoreconnect.apple.com";

function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function jwt() {
  if (!issuerId.trim()) throw new Error("Missing APP_STORE_CONNECT_ISSUER_ID.");
  if (!fs.existsSync(p8Path)) throw new Error(`API key file not found: ${p8Path}`);
  if (!privateKey) privateKey = fs.readFileSync(p8Path, "utf8");
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iss: issuerId, aud: "appstoreconnect-v1", exp: Math.floor(Date.now() / 1000) + 18 * 60 }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(signature)}`;
}
async function asc(pathname, init = {}) {
  let response;
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      response = await fetch(`${apiBase}${pathname}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${jwt()}`,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers || {}),
        },
      });
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      if (attempt < 4) await sleep(attempt * 1500);
    }
  }
  if (!response) throw new Error(`App Store Connect request failed after retries: ${lastError?.message || "unknown network error"}`);
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${JSON.stringify(body?.errors || "")}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// folder -> Apple screenshotDisplayType. Verified against this account's live App
// Store Connect API schema (a request for an unsupported type returns a 409 listing
// every valid enum value): "APP_IPHONE_69" is NOT one of them here, even though
// Apple's marketing docs call the 6.9" iPhone the current primary size. The largest
// iPhone type this account's API exposes is APP_IPHONE_65 — which is also what every
// previously-approved version of this app shipped with (no dedicated 6.9" set; Apple
// auto-scales the 6.5" set for the newest iPhone display class). Re-verify the enum
// list (via a deliberately-wrong POST) if Apple's schema changes in the future.
const SCREENSHOT_SETS = [
  { dir: "ios-65-appstore-upload", displayType: "APP_IPHONE_65", width: 1242, height: 2688 },
  { dir: "ipad-appstore-upload", displayType: "APP_IPAD_PRO_3GEN_129", width: 2064, height: 2752 },
];

function listingManifests() {
  const marketing = path.join(root, "marketing");
  const files = fs.readdirSync(marketing)
    .filter((file) => /^appstore-listing\.[A-Za-z]{2}-[A-Za-z]{2}\.json$/.test(file))
    .sort((a, b) => a.localeCompare(b));
  const manifests = files.map((file) => JSON.parse(fs.readFileSync(path.join(marketing, file), "utf8")));
  const selected = localeFilter
    ? manifests.filter((manifest) => manifest.locale === localeFilter)
    : manifests.filter((manifest) => includeEnglish || manifest.locale !== "en-US");
  if (!selected.length) throw new Error(localeFilter ? `No App Store manifest found for ${localeFilter}` : "No App Store listing manifests found");
  return selected;
}

function localizedAssetDir(locale, dir) {
  return locale === "en-US"
    ? path.join(root, "marketing", dir)
    : path.join(root, "marketing", "localized", locale, dir);
}

function orderedFiles(dir) {
  if (!fs.existsSync(dir)) throw new Error(`Missing localized screenshot directory: ${dir}`);
  const files = fs.readdirSync(dir)
    .filter((f) => /^\d\d-.*\.png$/i.test(f))
    .sort((a, b) => a.localeCompare(b));
  if (files.length !== 8) throw new Error(`${dir} has ${files.length} screenshots; expected 8`);
  return files;
}

function md5OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("md5");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

async function validateScreenshotAssets(files, width, height) {
  for (const file of files) {
    const metadata = await sharp(file).metadata();
    if (metadata.width !== width || metadata.height !== height) throw new Error(`${file} is ${metadata.width}x${metadata.height}; expected ${width}x${height}`);
    if (metadata.hasAlpha) throw new Error(`${file} has transparency; App Store artwork must be opaque`);
  }
}

async function ensureScreenshotSet(localizationId, displayType) {
  const existing = (await asc(`/v1/appStoreVersionLocalizations/${localizationId}/appScreenshotSets`)).data || [];
  const found = existing.find((s) => s.attributes?.screenshotDisplayType === displayType);
  if (found) return found;
  console.log(`  creating appScreenshotSet ${displayType}`);
  const created = await asc("/v1/appScreenshotSets", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "appScreenshotSets",
        attributes: { screenshotDisplayType: displayType },
        relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: localizationId } } },
      },
    }),
  });
  return created.data;
}

async function clearScreenshotSet(setId) {
  const shots = (await asc(`/v1/appScreenshotSets/${setId}/appScreenshots`)).data || [];
  for (const s of shots) {
    console.log(`    deleting stale screenshot ${s.id} (${s.attributes?.fileName})`);
    await asc(`/v1/appScreenshots/${s.id}`, { method: "DELETE" });
  }
}

// iPad-size screenshots (2064x2752) have been observed to take well over 3 minutes
// to reach COMPLETE — this timeout must stay generous, not just cover the phone set.
async function waitForComplete(screenshotId, fileName, timeoutMs = 8 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const check = await asc(`/v1/appScreenshots/${screenshotId}`);
    const state = check.data?.attributes?.assetDeliveryState?.state;
    if (state === "COMPLETE") return screenshotId;
    if (state === "FAILED") throw new Error(`Screenshot ${fileName} failed processing: ${JSON.stringify(check.data.attributes.assetDeliveryState.errors)}`);
    await sleep(5000);
  }
  throw new Error(`Timed out waiting for ${fileName} to finish processing.`);
}

async function uploadOneScreenshot(setId, filePath) {
  const fileName = path.basename(filePath);
  const fileSize = fs.statSync(filePath).size;
  const created = await asc("/v1/appScreenshots", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "appScreenshots",
        attributes: { fileName, fileSize },
        relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: setId } } },
      },
    }),
  });
  const screenshotId = created.data.id;
  const ops = created.data.attributes.uploadOperations || [];
  const buf = fs.readFileSync(filePath);
  for (const op of ops) {
    const chunk = buf.subarray(op.offset, op.offset + op.length);
    const headers = {};
    for (const h of op.requestHeaders || []) headers[h.name] = h.value;
    let lastError;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const putRes = await fetch(op.url, { method: op.method || "PUT", headers, body: chunk });
        if (!putRes.ok) throw new Error(`${putRes.status} ${await putRes.text()}`);
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 4) await sleep(attempt * 1500);
      }
    }
    if (lastError) throw new Error(`Upload PUT failed for ${fileName} after retries: ${lastError.message}`);
  }
  const checksum = await md5OfFile(filePath);
  await asc(`/v1/appScreenshots/${screenshotId}`, {
    method: "PATCH",
    body: JSON.stringify({ data: { type: "appScreenshots", id: screenshotId, attributes: { uploaded: true, sourceFileChecksum: checksum } } }),
  });
  return waitForComplete(screenshotId, fileName);
}

async function orderScreenshots(setId, orderedIds) {
  await asc(`/v1/appScreenshotSets/${setId}/relationships/appScreenshots`, {
    method: "PATCH",
    body: JSON.stringify({ data: orderedIds.map((id) => ({ type: "appScreenshots", id })) }),
  });
}

async function main() {
  const manifests = listingManifests();
  for (const manifest of manifests) {
    for (const { dir, width, height } of SCREENSHOT_SETS) {
      const assetDir = localizedAssetDir(manifest.locale, dir);
      const files = orderedFiles(assetDir).map((file) => path.join(assetDir, file));
      await validateScreenshotAssets(files, width, height);
      console.log(`[screenshots:ios] checked ${manifest.locale} ${path.basename(assetDir)} (${files.length} opaque ${width}x${height} files)`);
    }
  }
  if (checkOnly) return;
  console.log(`[screenshots:ios] looking for ${bundleId} version ${versionString}`);
  const app = (await asc(`/v1/apps?filter[bundleId]=${bundleId}&limit=1`)).data[0];
  if (!app) throw new Error(`No app found for bundle id ${bundleId}`);
  const ver = (await asc(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${versionString}&limit=1`)).data[0];
  if (!ver) throw new Error(`Version ${versionString} not found`);
  console.log(`[screenshots:ios] version state=${ver.attributes.appStoreState} id=${ver.id}`);
  const locs = (await asc(`/v1/appStoreVersions/${ver.id}/appStoreVersionLocalizations`)).data || [];
  const localizationsByLocale = new Map(locs.map((loc) => [loc.attributes.locale, loc]));
  for (const manifest of manifests) {
    const loc = localizationsByLocale.get(manifest.locale);
    if (!loc) throw new Error(`Version ${versionString} has no ${manifest.locale} localization. Publish metadata first with scripts/publish-ios-listing.mjs --write.`);
    console.log(`[screenshots:ios] locale ${manifest.locale} (${manifest.country || "localized"})`);
    for (const { dir, displayType, width, height } of SCREENSHOT_SETS) {
      const assetDir = localizedAssetDir(manifest.locale, dir);
      const files = orderedFiles(assetDir).map((f) => path.join(assetDir, f));
      await validateScreenshotAssets(files, width, height);
      console.log(` ${displayType} <- ${path.relative(root, assetDir)} (${files.length} localized files)`);
      const set = await ensureScreenshotSet(loc.id, displayType);
      await clearScreenshotSet(set.id);
      const ids = [];
      for (const file of files) {
        console.log(`   uploading ${path.basename(file)}`);
        const id = await uploadOneScreenshot(set.id, file);
        ids.push(id);
      }
      await orderScreenshots(set.id, ids);
      console.log(`   ${displayType} done: ${ids.length} screenshots in order`);
    }
  }
  console.log("[screenshots:ios] all screenshot sets uploaded");
}

const keepAlive = setInterval(() => {}, 1_000);
try {
  await main();
} catch (error) {
  console.error(`[screenshots:ios] ${error.message}`);
  process.exit(1);
} finally {
  clearInterval(keepAlive);
}
