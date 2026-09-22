#!/usr/bin/env node

/** Creates or verifies the two-upload consumable in App Store Connect and Google Play. */
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";
import { UPLOAD_PACK_PRODUCT_ID } from "../src/lib/uploadCredits";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false, quiet: true });
}

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
const target = args.has("--ios") ? "ios" : args.has("--android") ? "android" : "all";
if (args.has("--ios") && args.has("--android")) throw new Error("Choose at most one platform selector.");
if ([...args].some((arg) => !["--apply", "--check", "--ios", "--android", "--help"].includes(arg))) throw new Error("Use --check (default) or --apply, with optional --ios or --android.");
if (args.has("--help")) {
  console.log("Use --check (default) or --apply, with optional --ios or --android.");
  process.exit(0);
}

const APPLE_API = "https://api.appstoreconnect.apple.com";
const APPLE_LOCALE = "en-CA";
const APPLE_TERRITORY = "CAN";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_LATENCY = "PRODUCT_UPDATE_LATENCY_TOLERANCE_LATENCY_SENSITIVE";
const PLAY_LOCALE = "en-US";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let nextAppleRequestAt = 0;
type Json = Record<string, any>;
type UploadProduct = { productId: string; price: string; name: string; description: string };
const product: UploadProduct = {
  productId: UPLOAD_PACK_PRODUCT_ID,
  price: "CA$4.99",
  name: "Fasti Upload Pack: 2",
  description: "Two extra uploads in Fasti. Credits never expire.",
};

function asArray(value: unknown): any[] { return Array.isArray(value) ? value : []; }
function errorDetail(body: any): string {
  const errors = asArray(body?.errors).map((entry) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | "));
  return errors.length ? errors.join("; ") : JSON.stringify(body || {});
}
function b64(value: string | Buffer): string { return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
function priceNumber(value: string): number { const n = Number(value.replace(/[^0-9.]/g, "")); if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid price: ${value}`); return n; }
function priceMatches(actual: unknown, expected: string): boolean { const a = Number(actual); return Number.isFinite(a) && Math.abs(a - priceNumber(expected)) < 0.00001; }

function appleConfig() {
  const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
  const issuerId = String(process.env.APP_STORE_CONNECT_ISSUER_ID || "").trim();
  const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
  if (!issuerId) throw new Error("Missing APP_STORE_CONNECT_ISSUER_ID.");
  if (!fs.existsSync(p8Path)) throw new Error(`App Store Connect API key not found: ${p8Path}`);
  return { keyId, issuerId, privateKey: fs.readFileSync(p8Path, "utf8"), bundleId: process.env.IOS_BUNDLE_ID || "com.getfasti.app" };
}
function appleToken(config: ReturnType<typeof appleConfig>): string {
  const header = b64(JSON.stringify({ alg: "ES256", kid: config.keyId, typ: "JWT" }));
  const payload = b64(JSON.stringify({ iss: config.issuerId, aud: "appstoreconnect-v1", exp: Math.floor(Date.now() / 1000) + 18 * 60 }));
  const signingInput = `${header}.${payload}`;
  return `${signingInput}.${b64(crypto.sign("sha256", Buffer.from(signingInput), { key: config.privateKey, dsaEncoding: "ieee-p1363" }))}`;
}
async function appleRequest(config: ReturnType<typeof appleConfig>, pathname: string, init: RequestInit = {}): Promise<Json> {
  const waitMs = nextAppleRequestAt - Date.now();
  if (waitMs > 0) await sleep(waitMs);
  nextAppleRequestAt = Date.now() + 850;
  const response = await fetch(pathname.startsWith("http") ? pathname : `${APPLE_API}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${appleToken(config)}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
  });
  const text = await response.text();
  let body: Json = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
  return body;
}
async function appleAll(config: ReturnType<typeof appleConfig>, pathname: string): Promise<any[]> {
  const rows: any[] = []; let next = pathname;
  while (next) { const page = await appleRequest(config, next); rows.push(...asArray(page.data)); next = typeof page.links?.next === "string" ? page.links.next : ""; }
  return rows;
}
async function appleApp(config: ReturnType<typeof appleConfig>): Promise<any> {
  const query = new URLSearchParams({ "filter[bundleId]": config.bundleId, limit: "1" });
  const app = (await appleRequest(config, `/v1/apps?${query}`)).data?.[0];
  if (!app?.id) throw new Error(`App Store Connect has no app with bundle ID ${config.bundleId}.`);
  return app;
}
function appleCreateProduct(appId: string): Json {
  return { data: { type: "inAppPurchases", attributes: { name: product.name, productId: product.productId, inAppPurchaseType: "CONSUMABLE", reviewNote: "Review: In Settings, open the upload refill row beneath the Free tier. The upload-limit paywall offers exactly two extra uploads for CA$4.99. Complete the purchase and retry an import.", familySharable: false }, relationships: { app: { data: { type: "apps", id: appId } } } } };
}
async function appleDraftVersion(config: ReturnType<typeof appleConfig>, iap: any): Promise<any> {
  const versions = await appleAll(config, `/v2/inAppPurchases/${iap.id}/versions?limit=50`);
  // Reuse any non-terminal inflight review version. Apple can return
  // WAITING_FOR_SCREENSHOT or WAITING_FOR_REVIEW after a previous run, and
  // creating another version then fails with STATE_ERROR.ALREADY_EXISTS.
  const terminalStates = new Set(["REJECTED", "DEVELOPER_REJECTED", "REMOVED"]);
  const draft = versions.find((version) => version.id && !terminalStates.has(String(version.attributes?.state || "").toUpperCase()));
  if (draft?.id) return draft;
  if (!apply) {
    // Apple can omit a rejected product's inflight version from /versions.
    // The apply path resolves it from Apple's conflict response; check mode
    // can still validate product-level price and availability state.
    if (String(iap.attributes?.state || "").toUpperCase() !== "MISSING_METADATA") return null;
    throw new Error(`${product.productId} is missing a PREPARE_FOR_SUBMISSION review version.`);
  }
  try {
    return (await appleRequest(config, "/v1/inAppPurchaseVersions", { method: "POST", body: JSON.stringify({ data: { type: "inAppPurchaseVersions", relationships: { inAppPurchase: { data: { type: "inAppPurchases", id: iap.id } } } } }) })).data;
  } catch (error) {
    // Apple may expose the inflight version only through the conflict detail
    // for a short period; resolve that ID instead of creating a duplicate.
    const match = String(error).match(/inflight version with id ['\"]([^'\"]+)['\"]/i);
    if (!match?.[1]) throw error;
    return (await appleRequest(config, `/v1/inAppPurchaseVersions/${match[1]}`)).data;
  }
}
function assetState(asset: any): string { return String(asset?.attributes?.assetDeliveryState?.state || ""); }
function assetComplete(asset: any): boolean { return assetState(asset) === "COMPLETE"; }
function jpegAsset(source: string, destination: string): { fileName: string; bytes: Buffer; checksum: string } {
  if (!fs.existsSync(source)) throw new Error(`Apple review screenshot source is missing: ${source}`);
  if (!fs.existsSync(destination)) {
    const result = spawnSync("sips", ["-z", "2778", "1284", "-s", "format", "jpeg", "-s", "formatOptions", "100", source, "--out", destination], { encoding: "utf8" });
    if (result.status !== 0 || !fs.existsSync(destination)) throw new Error(`Could not prepare the Apple review screenshot: ${result.stderr || result.stdout || "sips failed"}`);
  }
  const bytes = fs.readFileSync(destination);
  return { fileName: path.basename(destination), bytes, checksum: crypto.createHash("md5").update(bytes).digest("hex") };
}
async function uploadAsset(asset: any, payload: ReturnType<typeof jpegAsset>): Promise<void> {
  for (const operation of asArray(asset?.attributes?.uploadOperations)) {
    const offset = Number(operation.offset), length = Number(operation.length);
    const response = await fetch(String(operation.url), { method: String(operation.method || "PUT"), headers: Object.fromEntries(asArray(operation.requestHeaders).map((header) => [String(header.name), String(header.value)])), body: payload.bytes.subarray(offset, offset + length) });
    if (!response.ok) throw new Error(`Apple asset upload failed with ${response.status}.`);
  }
}
async function waitAsset(config: ReturnType<typeof appleConfig>, pathname: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const asset = (await appleRequest(config, pathname)).data;
    if (assetComplete(asset)) return;
    if (assetState(asset) === "FAILED") throw new Error(`Apple asset processing failed: ${JSON.stringify(asset?.attributes?.assetDeliveryState?.errors || [])}`);
    await sleep(1000);
  }
  throw new Error("Apple asset processing did not finish.");
}
async function ensureAppleLocalization(config: ReturnType<typeof appleConfig>, iap: any, version: any): Promise<void> {
  if (!version?.id) return;
  const localizations = await appleAll(config, `/v1/inAppPurchaseVersions/${version.id}/localizations?limit=50`);
  if (localizations.some((row) => row.attributes?.locale === APPLE_LOCALE)) return;
  if (!apply) throw new Error(`${product.productId} is missing ${APPLE_LOCALE} localization.`);
  await appleRequest(config, "/v2/inAppPurchaseLocalizations", { method: "POST", body: JSON.stringify({ data: { type: "inAppPurchaseLocalizations", attributes: { locale: APPLE_LOCALE, name: product.name, description: product.description }, relationships: { version: { data: { type: "inAppPurchaseVersions", id: version.id } } } } }) });
}
async function ensureAppleScreenshot(config: ReturnType<typeof appleConfig>, iap: any): Promise<void> {
  let existing: any = null;
  try { existing = (await appleRequest(config, `/v2/inAppPurchases/${iap.id}/appStoreReviewScreenshot`)).data || null; } catch (error) { if (!String(error).includes("failed with 404")) throw error; }
  if (assetComplete(existing)) return;
  if (existing?.id && !apply) throw new Error(`${product.productId} has an incomplete Apple review screenshot.`);
  if (existing?.id && apply) await appleRequest(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${existing.id}`, { method: "DELETE" });
  if (!apply) throw new Error(`${product.productId} is missing its Apple review screenshot.`);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fasti-upload-pack-"));
  const payload = jpegAsset(path.join(root, "web", "screenshots", "fasti-today.png"), path.join(tempDir, `${product.productId}-review.jpg`));
  const asset = (await appleRequest(config, "/v1/inAppPurchaseAppStoreReviewScreenshots", { method: "POST", body: JSON.stringify({ data: { type: "inAppPurchaseAppStoreReviewScreenshots", attributes: { fileName: payload.fileName, fileSize: payload.bytes.length }, relationships: { inAppPurchaseV2: { data: { type: "inAppPurchases", id: iap.id } } } } }) })).data;
  await uploadAsset(asset, payload);
  await appleRequest(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${asset.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "inAppPurchaseAppStoreReviewScreenshots", id: asset.id, attributes: { uploaded: true, sourceFileChecksum: payload.checksum } } }) });
  await waitAsset(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${asset.id}`);
}
async function applePrice(config: ReturnType<typeof appleConfig>, iap: any): Promise<any | null> {
  try { return (await appleRequest(config, `/v2/inAppPurchases/${iap.id}/iapPriceSchedule`)).data || null; } catch (error) { if (String(error).includes("failed with 404")) return null; throw error; }
}

async function appleTerritoryIds(config: ReturnType<typeof appleConfig>): Promise<string[]> {
  const territories = await appleAll(config, "/v1/territories?limit=200");
  const ids = territories.map((territory) => territory.id).filter((id): id is string => typeof id === "string");
  if (!ids.length) throw new Error("App Store Connect did not return any sale territories.");
  return ids;
}

async function appleAvailability(config: ReturnType<typeof appleConfig>, iap: any): Promise<any | null> {
  try { return (await appleRequest(config, `/v2/inAppPurchases/${iap.id}/inAppPurchaseAvailability`)).data || null; }
  catch (error) { if (String(error).includes("failed with 404")) return null; throw error; }
}

async function ensureAppleAvailability(config: ReturnType<typeof appleConfig>, iap: any, territories: readonly string[]): Promise<void> {
  const availability = await appleAvailability(config, iap);
  let currentTerritories: string[] = [];
  if (availability?.id) {
    currentTerritories = (await appleAll(config, `/v1/inAppPurchaseAvailabilities/${availability.id}/availableTerritories?limit=200`))
      .map((territory) => territory.id)
      .filter((id): id is string => typeof id === "string");
  }
  const allTerritoriesEnabled = currentTerritories.length === territories.length
    && territories.every((territory) => currentTerritories.includes(territory));
  if (availability?.attributes?.availableInNewTerritories === true && allTerritoriesEnabled) return;
  if (!apply) throw new Error(`${product.productId} is not available in every App Store territory.`);
  await appleRequest(config, "/v1/inAppPurchaseAvailabilities", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "inAppPurchaseAvailabilities",
        attributes: { availableInNewTerritories: true },
        relationships: {
          availableTerritories: { data: territories.map((id) => ({ type: "territories", id })) },
          inAppPurchase: { data: { type: "inAppPurchases", id: iap.id } },
        },
      },
    }),
  });
}
async function ensureApplePrice(config: ReturnType<typeof appleConfig>, iap: any): Promise<void> {
  const schedule = await applePrice(config, iap);
  const prices = schedule?.id ? await appleManualPrices(config, schedule.id) : [];
  if (prices.some((row) => priceMatches(row.attributes?.customerPrice, product.price))) return;
  if (prices.length) throw new Error(`${product.productId} already has a different Canadian price.`);
  if (!apply) throw new Error(`${product.productId} is missing its CA$4.99 Canadian price.`);
  const points = asArray((await appleRequest(config, `/v2/inAppPurchases/${iap.id}/pricePoints?filter[territory]=${APPLE_TERRITORY}&fields[inAppPurchasePricePoints]=customerPrice,territory&limit=8000`)).data);
  const point = points.find((row) => priceMatches(row.attributes?.customerPrice, product.price));
  if (!point?.id) throw new Error(`${product.productId} has no CA$4.99 Canadian price point.`);
  const localId = `\${uploadPackPrice${iap.id}}`;
  await appleRequest(config, "/v1/inAppPurchasePriceSchedules", { method: "POST", body: JSON.stringify({ data: { type: "inAppPurchasePriceSchedules", relationships: { inAppPurchase: { data: { type: "inAppPurchases", id: iap.id } }, baseTerritory: { data: { type: "territories", id: APPLE_TERRITORY } }, manualPrices: { data: [{ type: "inAppPurchasePrices", id: localId }] } } }, included: [{ type: "inAppPurchasePrices", id: localId, attributes: { startDate: null }, relationships: { inAppPurchaseV2: { data: { type: "inAppPurchases", id: iap.id } }, inAppPurchasePricePoint: { data: { type: "inAppPurchasePricePoints", id: point.id } } } }] }) });
}
async function appleManualPrices(config: ReturnType<typeof appleConfig>, scheduleId: string): Promise<any[]> {
  const query = new URLSearchParams({ "filter[territory]": APPLE_TERRITORY, include: "inAppPurchasePricePoint", "fields[inAppPurchasePricePoints]": "customerPrice,territory", limit: "200" });
  const response = await appleRequest(config, `/v1/inAppPurchasePriceSchedules/${scheduleId}/manualPrices?${query}`);
  return [...asArray(response.data), ...asArray(response.included).filter((entry) => entry.type === "inAppPurchasePricePoints")];
}
async function ensureApple(config: ReturnType<typeof appleConfig>): Promise<void> {
  const app = await appleApp(config);
  const territories = await appleTerritoryIds(config);
  const products = await appleAll(config, `/v1/apps/${app.id}/inAppPurchasesV2?filter[productId]=${encodeURIComponent(product.productId)}&limit=10`);
  let iap = products[0];
  if (!iap) {
    if (!apply) throw new Error(`${product.productId} is missing from App Store Connect.`);
    iap = (await appleRequest(config, "/v2/inAppPurchases", { method: "POST", body: JSON.stringify(appleCreateProduct(app.id)) })).data;
  }
  if (iap.attributes?.inAppPurchaseType !== "CONSUMABLE") throw new Error(`${product.productId} is not a consumable in App Store Connect.`);
  const version = await appleDraftVersion(config, iap);
  await ensureAppleLocalization(config, iap, version);
  await ensureAppleScreenshot(config, iap);
  await ensureAppleAvailability(config, iap, territories);
  await ensureApplePrice(config, iap);
  const state = String((await appleRequest(config, `/v2/inAppPurchases/${iap.id}?fields[inAppPurchases]=state`)).data?.attributes?.state || "");
  if (!state || state === "MISSING_METADATA") throw new Error(`${product.productId} is still missing App Store review metadata.`);
  const status = state === "APPROVED" ? "verified" : `configured (${state}; awaiting Apple submission/review)`;
  console.log(`[upload-pack:ios] ${apply ? "provisioned" : status} ${product.productId}`);
}

function playConfig(): Promise<{ packageName: string; token: string }> {
  return (async () => {
    const packageName = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
    const keyPath = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
    if (!fs.existsSync(keyPath)) throw new Error(`Google Play service account not found: ${keyPath}`);
    const auth = new GoogleAuth({ keyFile: keyPath, scopes: [PLAY_SCOPE] });
    const client = await auth.getClient(); const token = (await client.getAccessToken()).token;
    if (!token) throw new Error("Google Play service account did not issue an access token.");
    return { packageName, token };
  })();
}
async function playRequest(config: Awaited<ReturnType<typeof playConfig>>, pathname: string, init: RequestInit = {}): Promise<Json> {
  const response = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(config.packageName)}${pathname}`, { ...init, headers: { Authorization: `Bearer ${config.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) } });
  const text = await response.text(); let body: Json = {}; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
  return body;
}
async function ensurePlay(): Promise<void> {
  const config = await playConfig();
  const page = await playRequest(config, `/oneTimeProducts?pageSize=1000`);
  const existing = asArray(page.oneTimeProducts).find((row) => row.productId === product.productId);
  if (existing && !existing.listings?.some((row: any) => row.languageCode === PLAY_LOCALE && row.title && row.description)) throw new Error(`${product.productId} is missing its Google Play listing.`);
  const option = existing?.purchaseOptions?.find((row: any) => row.purchaseOptionId === "buy");
  if (existing && option?.state === "ACTIVE") {
    console.log(`[upload-pack:android] verified ${product.productId}`);
    return;
  }
  if (!apply) throw new Error(existing ? `${product.productId} is not active in Google Play.` : `${product.productId} is missing from Google Play.`);
  const conversion = await playRequest(config, "/pricing:convertRegionPrices", { method: "POST", body: JSON.stringify({ price: { currencyCode: "CAD", units: "4", nanos: 99_000_000 }, regionsVersion: undefined }) });
  const regional = Object.values(conversion.convertedRegionPrices || {}).map((entry: any) => ({ regionCode: entry.regionCode, price: entry.price, availability: "AVAILABLE" }));
  const oneTimeProduct = { packageName: config.packageName, productId: product.productId, listings: [{ languageCode: PLAY_LOCALE, title: product.name, description: product.description }], purchaseOptions: [{ purchaseOptionId: "buy", buyOption: { multiQuantityEnabled: false, legacyCompatible: true }, regionalPricingAndAvailabilityConfigs: regional, newRegionsConfig: { usdPrice: conversion.convertedOtherRegionsPrice.usdPrice, eurPrice: conversion.convertedOtherRegionsPrice.eurPrice, availability: "AVAILABLE" } }] };
  await playRequest(config, "/oneTimeProducts:batchUpdate", { method: "POST", body: JSON.stringify({ requests: [{ oneTimeProduct, updateMask: "listings,purchaseOptions", allowMissing: true, regionsVersion: { version: conversion.regionVersion.version }, latencyTolerance: PLAY_LATENCY }] }) });
  const refreshed = await playRequest(config, `/oneTimeProducts?pageSize=1000`);
  const created = asArray(refreshed.oneTimeProducts).find((row) => row.productId === product.productId);
  if (created?.purchaseOptions?.find((row: any) => row.purchaseOptionId === "buy")?.state !== "ACTIVE") {
    await playRequest(config, "/oneTimeProducts/-/purchaseOptions:batchUpdateStates", { method: "POST", body: JSON.stringify({ requests: [{ activatePurchaseOptionRequest: { packageName: config.packageName, productId: product.productId, purchaseOptionId: "buy", latencyTolerance: PLAY_LATENCY } }] }) });
  }
  console.log(`[upload-pack:android] provisioned ${product.productId}`);
}

async function main(): Promise<void> {
  if (target === "all" || target === "ios") await ensureApple(appleConfig());
  if (target === "all" || target === "android") await ensurePlay();
}
main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
