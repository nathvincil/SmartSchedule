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

const args = process.argv.slice(2);
const flags = new Set(args);
const write = flags.has("--write");
const replaceImages = flags.has("--replace-images");
const verifyRemote = flags.has("--verify-remote");
const localizedOnly = flags.has("--localized-only");
const localeFilter = args.find((arg) => arg.startsWith("--locale="))?.slice("--locale=".length) || "";
const packageName = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const keyFile = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
const marketingDir = path.join(root, "marketing");
const screenshotNames = [
  "01-import-schedule.png", "02-today-dashboard.png", "03-grades-gpa.png", "04-leaderboard.png",
  "05-flashcards.png", "06-week-calendar.png", "07-people-sharing.png", "08-money-forecast.png",
];

function fail(message) { throw new Error(`[play-listing] ${message}`); }

function manifestPaths() {
  const files = fs.readdirSync(marketingDir)
    .filter((file) => /^playstore-listing\.[A-Za-z]{2}-[A-Za-z]{2}\.json$/.test(file))
    .sort((a, b) => a.localeCompare(b));
  const selected = localeFilter
    ? files.filter((file) => file === `playstore-listing.${localeFilter}.json`)
    : files.filter((file) => !localizedOnly || file !== "playstore-listing.en-US.json");
  if (!selected.length) fail(localeFilter ? `No manifest found for ${localeFilter}` : "No Play listing manifests found");
  return selected.map((file) => path.join(marketingDir, file));
}

function assetDirFor(locale) {
  return locale === "en-US" ? path.join(marketingDir, "playstore-upload") : path.join(marketingDir, "localized", locale, "playstore-upload");
}

async function imageInfo(file, expectedWidth, expectedHeight) {
  if (!fs.existsSync(file)) fail(`Missing asset: ${path.relative(root, file)}`);
  const metadata = await sharp(file).metadata();
  if (metadata.width !== expectedWidth || metadata.height !== expectedHeight) fail(`${path.basename(file)} is ${metadata.width}x${metadata.height}; expected ${expectedWidth}x${expectedHeight}`);
  if (metadata.hasAlpha) fail(`${path.basename(file)} has transparency; store artwork must be opaque`);
  return { file, width: metadata.width, height: metadata.height };
}

function assertLength(label, value, maximum, locale) {
  if (typeof value !== "string" || !value.trim()) fail(`${locale} ${label} is required`);
  if ([...value].length > maximum) fail(`${locale} ${label} is ${[...value].length} characters; Play allows ${maximum}`);
}

async function loadAndValidate(listingPath) {
  const listing = JSON.parse(fs.readFileSync(listingPath, "utf8"));
  const expectedLocale = path.basename(listingPath).match(/^playstore-listing\.(.+)\.json$/)?.[1];
  if (listing.language !== expectedLocale) fail(`${path.basename(listingPath)} declares ${listing.language}; expected ${expectedLocale}`);
  assertLength("title", listing.title, 30, listing.language);
  assertLength("short description", listing.shortDescription, 80, listing.language);
  assertLength("full description", listing.fullDescription, 4000, listing.language);
  assertLength("release notes", listing.releaseNotes, 500, listing.language);
  if (!Array.isArray(listing.tags) || !listing.tags.length) fail(`${listing.language} must document at least one Play Console tag`);
  const assetDir = assetDirFor(listing.language);
  const screenshots = await Promise.all(screenshotNames.map((name) => imageInfo(path.join(assetDir, name), 1080, 1920)));
  const featureGraphic = await imageInfo(path.join(assetDir, "feature-graphic-1024x500.png"), 1024, 500);
  const icon = await imageInfo(path.join(assetDir, "app-icon-512.png"), 512, 512);
  return { listing, assetDir, screenshots, featureGraphic, icon };
}

async function authHeaders() {
  if (!fs.existsSync(keyFile)) fail(`Google Play service account not found: ${keyFile}`);
  const auth = new GoogleAuth({ keyFile, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  const result = await auth.getClient().then((client) => client.getAccessToken());
  const token = typeof result === "string" ? result : result?.token;
  if (!token) fail("Google Play service account did not issue an access token");
  return { Authorization: `Bearer ${token}` };
}

function printPlan({ listing, assetDir, screenshots, featureGraphic, icon }) {
  console.log(`[play-listing] ${listing.language} (${listing.country || "localized"}): ${listing.title}`);
  console.log(`[play-listing] ${[...listing.shortDescription].length}/80 short, ${[...listing.fullDescription].length}/4000 full; assets=${path.relative(root, assetDir)}`);
  console.log(`[play-listing] ${screenshots.length} phone screenshots at ${screenshots[0].width}x${screenshots[0].height}; feature ${featureGraphic.width}x${featureGraphic.height}; icon ${icon.width}x${icon.height}`);
}

async function run() {
  const assetsByLocale = await Promise.all(manifestPaths().map(loadAndValidate));
  assetsByLocale.forEach(printPlan);
  if (!write && !verifyRemote) {
    console.log(`[play-listing] Validated ${assetsByLocale.length} locale(s). Re-run with --write --replace-images to publish all localized text and artwork.`);
    return;
  }
  if (write && !replaceImages) fail("Refusing to change listings without --replace-images; this prevents mixed-language screenshot sets.");

  const headers = await authHeaders();
  const apiBase = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`;
  const request = async (url, init = {}) => {
    const response = await fetch(url, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    const body = await response.text();
    if (!response.ok) fail(`${init.method || "GET"} ${url} failed with ${response.status}: ${body.slice(0, 600)}`);
    return body ? JSON.parse(body) : null;
  };

  const edit = await request(`${apiBase}/edits`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const editId = edit?.id;
  if (!editId) fail("Google Play created an edit without an id");
  let committed = false;
  try {
    for (const assets of assetsByLocale) {
      const { listing } = assets;
      const listingUrl = `${apiBase}/edits/${encodeURIComponent(editId)}/listings/${encodeURIComponent(listing.language)}`;
      if (verifyRemote && !write) {
        const remote = await request(listingUrl, { method: "GET" });
        for (const field of ["title", "shortDescription", "fullDescription"]) if (remote?.[field] !== listing[field]) fail(`${listing.language} remote ${field} does not match its manifest`);
        const counts = {};
        for (const imageType of ["phoneScreenshots", "featureGraphic", "icon"]) {
          const response = await request(`${listingUrl}/${imageType}`, { method: "GET" });
          counts[imageType] = (response?.images || []).length;
        }
        if (counts.phoneScreenshots !== assets.screenshots.length || counts.featureGraphic !== 1 || counts.icon !== 1) fail(`${listing.language} remote artwork counts are phone=${counts.phoneScreenshots}, feature=${counts.featureGraphic}, icon=${counts.icon}`);
        console.log(`[play-listing] ${listing.language} remote listing and artwork verified.`);
        continue;
      }

      await request(listingUrl, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: listing.title, shortDescription: listing.shortDescription, fullDescription: listing.fullDescription }) });
      for (const imageType of ["phoneScreenshots", "featureGraphic", "icon"]) {
        const existing = await request(`${listingUrl}/${imageType}`, { method: "GET" });
        for (const image of existing?.images || []) await request(`${listingUrl}/${imageType}/${encodeURIComponent(image.id)}`, { method: "DELETE" });
      }
      const upload = async (imageType, asset) => request(
        `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/edits/${encodeURIComponent(editId)}/listings/${encodeURIComponent(listing.language)}/${imageType}?uploadType=media`,
        { method: "POST", headers: { "Content-Type": "image/png" }, body: fs.readFileSync(asset.file) },
      );
      for (const screenshot of assets.screenshots) await upload("phoneScreenshots", screenshot);
      await upload("featureGraphic", assets.featureGraphic);
      await upload("icon", assets.icon);
      console.log(`[play-listing] ${listing.language} staged in the Play edit.`);
    }

    if (verifyRemote && !write) return;
    await request(`${apiBase}/edits/${encodeURIComponent(editId)}:validate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    await request(`${apiBase}/edits/${encodeURIComponent(editId)}:commit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    committed = true;
    console.log(`[play-listing] Published ${assetsByLocale.length} localized listing(s) and artwork. Review handling follows the account setting.`);
  } finally {
    if (!committed) {
      try { await request(`${apiBase}/edits/${encodeURIComponent(editId)}`, { method: "DELETE" }); } catch { /* best-effort cleanup */ }
    }
  }
}

run().catch((error) => { console.error(error.message || error); process.exit(1); });
