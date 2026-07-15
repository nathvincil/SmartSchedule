#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import sharp from "sharp";
import { GoogleAuth } from "google-auth-library";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const flags = new Set(process.argv.slice(2));
const write = flags.has("--write");
const replaceImages = flags.has("--replace-images");
const verifyRemote = flags.has("--verify-remote");
const packageName = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const keyFile = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
const listingPath = path.join(root, "marketing", "playstore-listing.en-US.json");
const assetDir = path.join(root, "marketing", "playstore-upload");
const screenshotNames = [
  "01-import-schedule.png",
  "02-today-dashboard.png",
  "03-money-forecast.png",
  "04-ai-planner-update.png",
  "05-courses-syllabi.png",
  "06-week-calendar.png",
  "07-planner-chat.png",
  "08-commute-leave-by.png",
];

function fail(message) {
  throw new Error(`[play-listing] ${message}`);
}

async function imageInfo(file, expectedWidth, expectedHeight) {
  if (!fs.existsSync(file)) fail(`Missing asset: ${path.relative(root, file)}`);
  const metadata = await sharp(file).metadata();
  if (metadata.width !== expectedWidth || metadata.height !== expectedHeight) {
    fail(`${path.basename(file)} is ${metadata.width}x${metadata.height}; expected ${expectedWidth}x${expectedHeight}`);
  }
  if (metadata.hasAlpha) fail(`${path.basename(file)} has transparency; store artwork must be opaque`);
  return { file, width: metadata.width, height: metadata.height };
}

function assertLength(label, value, maximum) {
  if (typeof value !== "string" || !value.trim()) fail(`${label} is required`);
  if ([...value].length > maximum) fail(`${label} is ${[...value].length} characters; Play allows ${maximum}`);
}

async function loadAndValidate() {
  if (!fs.existsSync(listingPath)) fail(`Missing listing manifest: ${path.relative(root, listingPath)}`);
  const listing = JSON.parse(fs.readFileSync(listingPath, "utf8"));
  assertLength("Title", listing.title, 30);
  assertLength("Short description", listing.shortDescription, 80);
  assertLength("Full description", listing.fullDescription, 4000);
  assertLength("Release notes", listing.releaseNotes, 500);
  if (listing.language !== "en-US") fail("This uploader expects the en-US listing manifest");
  if (!Array.isArray(listing.tags) || !listing.tags.length) fail("At least one Play Console tag must be documented");

  const screenshots = await Promise.all(screenshotNames.map((name) => imageInfo(path.join(assetDir, name), 1080, 1920)));
  const featureGraphic = await imageInfo(path.join(assetDir, "feature-graphic-1024x500.png"), 1024, 500);
  const icon = await imageInfo(path.join(assetDir, "app-icon-512.png"), 512, 512);
  return { listing, screenshots, featureGraphic, icon };
}

async function authHeaders() {
  if (!fs.existsSync(keyFile)) fail(`Google Play service account not found: ${keyFile}`);
  const auth = new GoogleAuth({ keyFile, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  const result = await auth.getClient().then((client) => client.getAccessToken());
  const token = typeof result === "string" ? result : result?.token;
  if (!token) fail("Google Play service account did not issue an access token");
  return { Authorization: `Bearer ${token}` };
}

function printPlan({ listing, screenshots, featureGraphic, icon }) {
  console.log(`[play-listing] ${listing.language}: ${listing.title}`);
  console.log(`[play-listing] ${[...listing.shortDescription].length}/80 short description, ${[...listing.fullDescription].length}/4000 full description`);
  console.log(`[play-listing] category=${listing.category}; tags=${listing.tags.join(", ")}`);
  console.log(`[play-listing] ${screenshots.length} phone screenshots at ${screenshots[0].width}x${screenshots[0].height}`);
  console.log(`[play-listing] feature graphic ${featureGraphic.width}x${featureGraphic.height}; icon ${icon.width}x${icon.height}`);
  console.log(`[play-listing] Data Safety and category/tags are documented in STORE_SUBMISSION.md; Play's publishing API does not expose those Console-only fields.`);
}

async function run() {
  const assets = await loadAndValidate();
  printPlan(assets);
  if (!write && !verifyRemote) {
    console.log("[play-listing] Validated only. Re-run with --write --replace-images to save this listing and replace the phone artwork in Play Console.");
    return;
  }
  if (write && !replaceImages) fail("Refusing to change the listing without --replace-images; this prevents a mixed, stale screenshot set.");

  const headers = await authHeaders();
  const apiBase = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`;
  const request = async (url, init = {}) => {
    const response = await fetch(url, {
      ...init,
      headers: { ...headers, ...(init.headers || {}) },
    });
    const body = await response.text();
    if (!response.ok) fail(`${init.method || "GET"} ${url} failed with ${response.status}: ${body.slice(0, 600)}`);
    return body ? JSON.parse(body) : null;
  };

  const edit = await request(`${apiBase}/edits`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const editId = edit?.id;
  if (!editId) fail("Google Play created an edit without an id");
  let committed = false;
  const listingUrl = `${apiBase}/edits/${encodeURIComponent(editId)}/listings/${assets.listing.language}`;
  const imageBase = `${listingUrl}`;
  try {
    if (verifyRemote && !write) {
      const remote = await request(listingUrl, { method: "GET" });
      for (const field of ["title", "shortDescription", "fullDescription"]) {
        if (remote?.[field] !== assets.listing[field]) fail(`Remote ${field} does not match the approved manifest`);
      }
      const imageCounts = {};
      for (const imageType of ["phoneScreenshots", "featureGraphic", "icon"]) {
        const response = await request(`${imageBase}/${imageType}`, { method: "GET" });
        imageCounts[imageType] = (response?.images || []).length;
      }
      if (imageCounts.phoneScreenshots !== assets.screenshots.length) fail(`Remote has ${imageCounts.phoneScreenshots} phone screenshots; expected ${assets.screenshots.length}`);
      if (imageCounts.featureGraphic !== 1 || imageCounts.icon !== 1) fail(`Remote artwork counts are feature=${imageCounts.featureGraphic}, icon=${imageCounts.icon}; expected one each`);
      console.log(`[play-listing] Remote Play listing verified: ${imageCounts.phoneScreenshots} phone screenshots, ${imageCounts.featureGraphic} feature graphic, ${imageCounts.icon} icon.`);
      return;
    }

    await request(listingUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: assets.listing.title,
        shortDescription: assets.listing.shortDescription,
        fullDescription: assets.listing.fullDescription,
      }),
    });

    for (const imageType of ["phoneScreenshots", "featureGraphic", "icon"]) {
      const existing = await request(`${imageBase}/${imageType}`, { method: "GET" });
      for (const image of existing?.images || []) {
        await request(`${imageBase}/${imageType}/${encodeURIComponent(image.id)}`, { method: "DELETE" });
      }
    }

    const upload = async (imageType, asset) => request(
      `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/listings/${assets.listing.language}/${imageType}?uploadType=media`,
      { method: "POST", headers: { "Content-Type": "image/png" }, body: fs.readFileSync(asset.file) },
    );
    for (const screenshot of assets.screenshots) await upload("phoneScreenshots", screenshot);
    await upload("featureGraphic", assets.featureGraphic);
    await upload("icon", assets.icon);

    await request(`${apiBase}/edits/${encodeURIComponent(editId)}:validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    // The account-level review setting decides whether this is queued immediately.
    // Supplying changesNotSentForReview causes automatic-review accounts to reject
    // the edit, so intentionally leave the optional query parameter unset.
    await request(`${apiBase}/edits/${encodeURIComponent(editId)}:commit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    committed = true;
    console.log("[play-listing] Saved listing and artwork in Play Console. Review handling follows the account's automatic-review setting.");
  } finally {
    if (!committed) {
      try {
        await request(`${apiBase}/edits/${encodeURIComponent(editId)}`, { method: "DELETE" });
      } catch {
        // The primary error tells the operator what needs attention; cleanup is best effort.
      }
    }
  }
}

run().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
