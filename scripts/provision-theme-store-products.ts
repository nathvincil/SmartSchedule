#!/usr/bin/env node

/**
 * Creates and verifies the permanent theme-unlock catalog in App Store Connect
 * and Google Play. The source of truth remains src/lib/themeCatalog.ts.
 *
 * Safe usage:
 *   npm run themes:stores:check
 *   npm run themes:stores:provision
 *   npm run themes:stores:check
 *
 * The script never changes an existing product's price, identifier, or type.
 * It only fills missing catalog entries, their en-CA metadata, initial Apple
 * price schedules, and inactive Play purchase options.
 */

import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";
import { ACCENT_META, PURCHASEABLE_THEMES, THEME_FALLBACK_PRICES, THEME_PRODUCT_IDS, type PurchasableTheme } from "../src/lib/themeCatalog";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs.filter((argument) => argument !== "--offset" && argument !== "--limit" && !/^\d+$/.test(argument)));
const apply = args.has("--apply");
const platform = args.has("--ios") ? "ios" : args.has("--android") ? "android" : "all";
function numericOption(name: "--offset" | "--limit"): number | undefined {
  const index = rawArgs.indexOf(name);
  if (index === -1) return undefined;
  const value = Number(rawArgs[index + 1]);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be followed by a non-negative integer.`);
  return value;
}
const offset = numericOption("--offset") || 0;
const limit = numericOption("--limit");
if (args.has("--help")) {
  console.log("Use --check (default) or --apply, with optional --ios or --android. Use --offset N --limit N to resume a bounded catalog slice.");
  process.exit(0);
}
for (let index = 0; index < rawArgs.length; index += 1) {
  const argument = rawArgs[index];
  if (["--apply", "--check", "--ios", "--android", "--help"].includes(argument)) continue;
  if (["--offset", "--limit"].includes(argument) && /^\d+$/.test(rawArgs[index + 1] || "")) {
    index += 1;
    continue;
  }
  throw new Error("Use --check (default) or --apply, with optional --ios or --android and --offset N --limit N.");
}
if (args.has("--ios") && args.has("--android")) throw new Error("Choose at most one platform selector.");

const APPLE_API = "https://api.appstoreconnect.apple.com";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_LATENCY = "PRODUCT_UPDATE_LATENCY_TOLERANCE_LATENCY_SENSITIVE";
const APPLE_LOCALE = "en-CA";
const APPLE_TERRITORY = "CAN";
const PLAY_DEFAULT_LOCALE = "en-US";
const PLAY_PURCHASE_OPTION_ID = "buy";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const APPLE_REQUEST_SPACING_MS = 850;
let nextAppleRequestAt = 0;

type Json = Record<string, any>;
type ThemeProduct = {
  theme: PurchasableTheme;
  productId: string;
  label: string;
  cadPrice: string;
  description: string;
};

const themeProducts: ThemeProduct[] = PURCHASEABLE_THEMES.map((theme) => ({
  theme,
  productId: THEME_PRODUCT_IDS[theme],
  label: ACCENT_META[theme].label,
  cadPrice: THEME_FALLBACK_PRICES[theme],
  // App Store Connect permits a maximum of 55 characters for this field.
  description: `Unlock the ${ACCENT_META[theme].label} theme in Fasti.`,
}));
const selectedThemeProducts = themeProducts.slice(offset, limit === undefined ? undefined : offset + limit);
if (!selectedThemeProducts.length) throw new Error("The selected theme-product range is empty.");
const appleAssetDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "fasti-theme-iap-"));
process.once("exit", () => fs.rmSync(appleAssetDirectory, { recursive: true, force: true }));

function errorDetail(body: any): string {
  const errors = Array.isArray(body?.errors) ? body.errors : [];
  const detail = errors.map((entry) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | ")).filter(Boolean);
  return detail.length ? detail.join("; ") : JSON.stringify(body || {});
}

function asArray(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

function cadMoney(displayPrice: string): { currencyCode: "CAD"; units: string; nanos: number } {
  const amount = Number(displayPrice.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error(`Invalid CAD price: ${displayPrice}`);
  const cents = Math.round(amount * 100);
  return {
    currencyCode: "CAD",
    units: String(Math.floor(cents / 100)),
    nanos: (cents % 100) * 10_000_000,
  };
}

function priceMatches(actual: unknown, expectedDisplay: string): boolean {
  const expected = Number(expectedDisplay.replace(/[^0-9.]/g, ""));
  const value = Number(actual);
  return Number.isFinite(expected) && Number.isFinite(value) && Math.abs(expected - value) < 0.00001;
}

function appleConfig() {
  const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
  const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "";
  const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
  const bundleId = process.env.IOS_BUNDLE_ID || "com.getfasti.app";
  if (!issuerId.trim()) throw new Error("Missing APP_STORE_CONNECT_ISSUER_ID.");
  if (!fs.existsSync(p8Path)) throw new Error(`App Store Connect API key not found: ${p8Path}`);
  return { keyId, issuerId, privateKey: fs.readFileSync(p8Path, "utf8"), bundleId };
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function appleJwt(config: ReturnType<typeof appleConfig>): string {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: config.issuerId,
    aud: "appstoreconnect-v1",
    exp: Math.floor(Date.now() / 1000) + 18 * 60,
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), { key: config.privateKey, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(signature)}`;
}

async function appleRequest(config: ReturnType<typeof appleConfig>, pathname: string, init: RequestInit = {}, retry = 4): Promise<Json> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= retry; attempt += 1) {
    try {
      const waitMs = nextAppleRequestAt - Date.now();
      if (waitMs > 0) await sleep(waitMs);
      nextAppleRequestAt = Date.now() + APPLE_REQUEST_SPACING_MS;
      const response = await fetch(pathname.startsWith("http") ? pathname : `${APPLE_API}${pathname}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${appleJwt(config)}`,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers || {}),
        },
      });
      const text = await response.text();
      const body = text ? JSON.parse(text) : {};
      if (response.ok) return body;
      if ((response.status === 429 || response.status >= 500) && attempt < retry) {
        await sleep(response.status === 429 ? attempt * 5_000 : attempt * 1_250);
        continue;
      }
      throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
    } catch (error) {
      lastError = error;
      if (attempt < retry) await sleep(attempt * 1_250);
    }
  }
  throw lastError;
}

async function appleListAll(config: ReturnType<typeof appleConfig>, pathname: string): Promise<any[]> {
  const results: any[] = [];
  let next = pathname;
  while (next) {
    const page = await appleRequest(config, next);
    results.push(...asArray(page.data));
    next = typeof page.links?.next === "string" ? page.links.next : "";
  }
  return results;
}

async function appleFindApp(config: ReturnType<typeof appleConfig>): Promise<any> {
  const query = new URLSearchParams({ "filter[bundleId]": config.bundleId, limit: "1" });
  const app = (await appleRequest(config, `/v1/apps?${query}`)).data?.[0];
  if (!app?.id) throw new Error(`App Store Connect has no app with bundle ID ${config.bundleId}.`);
  return app;
}

function appleCreateProduct(appId: string, product: ThemeProduct): Json {
  return {
    data: {
      type: "inAppPurchases",
      attributes: {
        name: `Fasti Theme ${product.label}`.slice(0, 64),
        productId: product.productId,
        inAppPurchaseType: "NON_CONSUMABLE",
        reviewNote: `Review: Settings > Appearance > Theme shop > ${product.label}. Select the theme and tap Unlock. This is a permanent cosmetic unlock; Restore purchases restores it on another device.`,
        familySharable: false,
      },
      relationships: { app: { data: { type: "apps", id: appId } } },
    },
  };
}

async function appleDraftVersion(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<any> {
  const versions = await appleListAll(config, `/v2/inAppPurchases/${appleProduct.id}/versions?limit=50`);
  // App Store Connect may label an already-created review version as
  // WAITING_FOR_SCREENSHOT/WAITING_FOR_REVIEW instead of PREPARE_FOR_SUBMISSION.
  // Reuse every non-terminal inflight version so retries never POST duplicates.
  const terminalStates = new Set(["REJECTED", "DEVELOPER_REJECTED", "REMOVED"]);
  const draft = versions.find((version) => version.id && !terminalStates.has(String(version.attributes?.state || "").toUpperCase()));
  if (draft?.id) return draft;
  if (!apply) {
    // Rejected products can retain an inflight version that Apple temporarily
    // omits from /versions; product-level state still distinguishes them from
    // products that are genuinely missing review metadata.
    if (String(appleProduct.attributes?.state || "").toUpperCase() !== "MISSING_METADATA") return null;
    throw new Error(`${product.productId} is missing an App Store review version.`);
  }
  let created: Json;
  try {
    created = await appleRequest(config, "/v1/inAppPurchaseVersions", {
      method: "POST",
      body: JSON.stringify({
        data: {
          type: "inAppPurchaseVersions",
          relationships: { inAppPurchase: { data: { type: "inAppPurchases", id: appleProduct.id } } },
        },
      }),
    });
  } catch (error) {
    // Apple can return an inflight version that is not yet visible from the
    // relationship collection. Resolve the ID from the conflict and reuse it.
    const match = String(error).match(/inflight version with id ['\"]([^'\"]+)['\"]/i);
    if (!match?.[1]) throw error;
    created = await appleRequest(config, `/v1/inAppPurchaseVersions/${match[1]}`);
  }
  if (!created.data?.id) throw new Error(`${product.productId} did not receive an App Store review-version ID.`);
  return created.data;
}

async function ensureAppleLocalization(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<any> {
  const version = await appleDraftVersion(config, appleProduct, product);
  if (!version?.id) {
    // Apple may hide the inflight version from the relationship collection
    // while the product remains REJECTED. The apply path resolves it from the
    // conflict response; check mode cannot, so continue with product-level
    // price and availability validation.
    if (String(appleProduct.attributes?.state || "").toUpperCase() !== "MISSING_METADATA") return null;
    throw new Error(`${product.productId} is still missing App Store review metadata.`);
  }
  const localizations = await appleListAll(config, `/v1/inAppPurchaseVersions/${version.id}/localizations?limit=50`);
  if (!localizations.some((localization) => localization.attributes?.locale === APPLE_LOCALE)) {
    if (!apply) throw new Error(`${product.productId} is missing ${APPLE_LOCALE} App Store review metadata.`);
    try {
      await appleRequest(config, "/v2/inAppPurchaseLocalizations", {
        method: "POST",
        body: JSON.stringify({
          data: {
            type: "inAppPurchaseLocalizations",
            attributes: { locale: APPLE_LOCALE, name: `Fasti Theme: ${product.label}`, description: product.description },
            relationships: { version: { data: { type: "inAppPurchaseVersions", id: version.id } } },
          },
        }),
      });
    } catch (error) {
      // Apple can briefly return an empty relationship immediately after a
      // localization has been created. A duplicate response is only harmless if
      // a read-back confirms the localization now exists.
      if (!String(error).includes("ATTRIBUTE.INVALID.DUPLICATE")) throw error;
      await sleep(750);
      const created = await appleListAll(config, `/v1/inAppPurchaseVersions/${version.id}/localizations?limit=50`);
      if (!created.some((localization) => localization.attributes?.locale === APPLE_LOCALE)) throw error;
    }
  }
  return version;
}

type AppleUploadAsset = {
  fileName: string;
  bytes: Buffer;
  checksum: string;
};

function appleJpegAsset(source: string, destination: string, width: number, height: number, label: string): AppleUploadAsset {
  if (!fs.existsSync(source)) throw new Error(`${label} source image is missing at ${source}.`);
  if (!fs.existsSync(destination)) {
    // Apple accepts flattened RGB JPEGs. The review screen uses Fasti's actual
    // mobile UI, and the promotion image uses its real per-theme artwork.
    const conversion = spawnSync("sips", [
      "-z", String(height), String(width),
      "-s", "format", "jpeg",
      "-s", "formatOptions", "100",
      "-s", "dpiWidth", "72",
      "-s", "dpiHeight", "72",
      source,
      "--out", destination,
    ], { encoding: "utf8" });
    if (conversion.status !== 0 || !fs.existsSync(destination)) {
      throw new Error(`Could not prepare ${label}: ${conversion.stderr || conversion.stdout || "sips failed"}`);
    }
  }
  const bytes = fs.readFileSync(destination);
  if (!bytes.length) throw new Error(`${label} produced an empty Apple image.`);
  return {
    fileName: path.basename(destination),
    bytes,
    checksum: crypto.createHash("md5").update(bytes).digest("hex"),
  };
}

function appleThemeImage(product: ThemeProduct): AppleUploadAsset {
  const source = path.join(root, "public", "theme-icons", `FastiThemeIcon_${product.theme}.png`);
  return appleJpegAsset(source, path.join(appleAssetDirectory, `${product.productId}.jpg`), 1024, 1024, `${product.productId} promotion image`);
}

function appleReviewScreenshotImage(product: ThemeProduct): AppleUploadAsset {
  const source = path.join(root, "web", "screenshots", "fasti-today.png");
  // 1284 x 2778 is Apple's current 6.5-inch portrait screenshot size.
  return appleJpegAsset(source, path.join(appleAssetDirectory, `${product.productId}-review.jpg`), 1284, 2778, `${product.productId} App Review screenshot`);
}

function appleAssetState(asset: any): string {
  return String(asset?.attributes?.assetDeliveryState?.state || "");
}

function appleAssetComplete(asset: any): boolean {
  return appleAssetState(asset) === "COMPLETE";
}

async function uploadAppleAsset(asset: any, payload: AppleUploadAsset, productId: string): Promise<void> {
  const operations = asArray(asset?.attributes?.uploadOperations);
  if (!operations.length) throw new Error(`${productId} did not receive Apple upload operations.`);
  for (const operation of operations) {
    const offset = Number(operation.offset);
    const length = Number(operation.length);
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length <= 0) {
      throw new Error(`${productId} received an invalid Apple upload operation.`);
    }
    const response = await fetch(String(operation.url), {
      method: String(operation.method || "PUT"),
      headers: Object.fromEntries(asArray(operation.requestHeaders).map((header) => [String(header.name), String(header.value)])),
      body: payload.bytes.subarray(offset, offset + length),
    });
    if (!response.ok) {
      throw new Error(`${productId} image upload failed with ${response.status}: ${(await response.text()).slice(0, 240)}`);
    }
  }
}

async function waitForAppleAsset(config: ReturnType<typeof appleConfig>, pathname: string, productId: string): Promise<void> {
  for (let attempt = 1; attempt <= 8; attempt += 1) {
    const asset = (await appleRequest(config, pathname)).data;
    if (appleAssetComplete(asset)) return;
    const state = appleAssetState(asset);
    if (state === "FAILED") {
      const details = JSON.stringify(asset?.attributes?.assetDeliveryState?.errors || []);
      throw new Error(`${productId} Apple image ${asset?.id || ""} processing failed: ${details}`);
    }
    if (attempt < 8) await sleep(1_000);
  }
  throw new Error(`${productId} Apple image upload did not finish processing.`);
}

async function ensureAppleVersionImage(
  config: ReturnType<typeof appleConfig>,
  version: any,
  product: ThemeProduct,
): Promise<void> {
  const images = await appleListAll(config, `/v1/inAppPurchaseVersions/${version.id}/images?limit=50`);
  if (images.some(appleAssetComplete)) return;
  if (images.length) throw new Error(`${product.productId} has an incomplete App Store promotion image ${images[0]?.id || ""} (${appleAssetState(images[0])}); resolve or remove it before retrying.`);
  if (!apply) throw new Error(`${product.productId} is missing its App Store promotion image.`);
  const payload = appleThemeImage(product);
  const reservation = await appleRequest(config, "/v2/inAppPurchaseImages", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "inAppPurchaseImages",
        attributes: { fileName: payload.fileName, fileSize: payload.bytes.length },
        relationships: { version: { data: { type: "inAppPurchaseVersions", id: version.id } } },
      },
    }),
  });
  const asset = reservation.data;
  if (!asset?.id) throw new Error(`${product.productId} did not receive an App Store promotion-image ID.`);
  await uploadAppleAsset(asset, payload, product.productId);
  await appleRequest(config, `/v2/inAppPurchaseImages/${asset.id}`, {
    method: "PATCH",
    body: JSON.stringify({ data: { type: "inAppPurchaseImages", id: asset.id, attributes: { uploaded: true } } }),
  });
  await waitForAppleAsset(config, `/v2/inAppPurchaseImages/${asset.id}`, product.productId);
}

async function appleReviewScreenshot(config: ReturnType<typeof appleConfig>, appleProduct: any): Promise<any | null> {
  try {
    return (await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}/appStoreReviewScreenshot`)).data || null;
  } catch (error) {
    if (String(error).includes("failed with 404")) return null;
    throw error;
  }
}

async function ensureAppleReviewScreenshot(
  config: ReturnType<typeof appleConfig>,
  appleProduct: any,
  product: ThemeProduct,
): Promise<void> {
  const existing = await appleReviewScreenshot(config, appleProduct);
  if (appleAssetComplete(existing)) return;
  if (existing?.id) {
    if (apply && appleAssetState(existing) === "FAILED") {
      await appleRequest(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${existing.id}`, { method: "DELETE" });
    } else {
      const details = JSON.stringify(existing.attributes?.assetDeliveryState?.errors || []);
      throw new Error(`${product.productId} has an incomplete App Review screenshot ${existing.id} (${appleAssetState(existing)}): ${details}`);
    }
  }
  if (!apply) throw new Error(`${product.productId} is missing its App Review screenshot.`);
  const payload = appleReviewScreenshotImage(product);
  const reservation = await appleRequest(config, "/v1/inAppPurchaseAppStoreReviewScreenshots", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "inAppPurchaseAppStoreReviewScreenshots",
        attributes: { fileName: payload.fileName, fileSize: payload.bytes.length },
        relationships: { inAppPurchaseV2: { data: { type: "inAppPurchases", id: appleProduct.id } } },
      },
    }),
  });
  const asset = reservation.data;
  if (!asset?.id) throw new Error(`${product.productId} did not receive an App Review screenshot ID.`);
  await uploadAppleAsset(asset, payload, product.productId);
  await appleRequest(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${asset.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      data: {
        type: "inAppPurchaseAppStoreReviewScreenshots",
        id: asset.id,
        attributes: { uploaded: true, sourceFileChecksum: payload.checksum },
      },
    }),
  });
  await waitForAppleAsset(config, `/v1/inAppPurchaseAppStoreReviewScreenshots/${asset.id}`, product.productId);
}

function appleReviewNote(product: ThemeProduct): string {
  return `Review: Settings > Appearance > Theme shop > ${product.label}. Select the theme and tap Unlock. This is a permanent cosmetic unlock; Restore purchases restores it on another device.`;
}

async function ensureAppleReviewNote(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<void> {
  const note = appleReviewNote(product);
  if (appleProduct.attributes?.reviewNote === note) return;
  if (!apply) throw new Error(`${product.productId} is missing its App Review instructions.`);
  await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}`, {
    method: "PATCH",
    body: JSON.stringify({ data: { type: "inAppPurchases", id: appleProduct.id, attributes: { reviewNote: note } } }),
  });
}

async function appleTerritoryIds(config: ReturnType<typeof appleConfig>): Promise<string[]> {
  const territories = await appleListAll(config, "/v1/territories?limit=200");
  const ids = territories.map((territory) => territory.id).filter((id): id is string => typeof id === "string");
  if (!ids.length) throw new Error("App Store Connect did not return any sale territories.");
  return ids;
}

async function appleAvailability(config: ReturnType<typeof appleConfig>, appleProduct: any): Promise<any | null> {
  try {
    const response = await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}/inAppPurchaseAvailability`);
    return response.data || null;
  } catch (error) {
    if (String(error).includes("failed with 404")) return null;
    throw error;
  }
}

async function ensureAppleAvailability(
  config: ReturnType<typeof appleConfig>,
  appleProduct: any,
  product: ThemeProduct,
  territories: readonly string[],
): Promise<void> {
  const availability = await appleAvailability(config, appleProduct);
  let currentTerritories: string[] = [];
  if (availability?.id) {
    currentTerritories = (await appleListAll(config, `/v1/inAppPurchaseAvailabilities/${availability.id}/availableTerritories?limit=200`))
      .map((territory) => territory.id)
      .filter((id): id is string => typeof id === "string");
  }
  const allTerritoriesEnabled = currentTerritories.length === territories.length
    && territories.every((territory) => currentTerritories.includes(territory));
  if (availability?.attributes?.availableInNewTerritories === true && allTerritoriesEnabled) return;
  if (!apply) throw new Error(`${product.productId} is not available in every App Store territory.`);

  // Apple now exposes sale territory selection through an availability resource
  // rather than the legacy create-time availableInAllTerritories attribute.
  await appleRequest(config, "/v1/inAppPurchaseAvailabilities", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "inAppPurchaseAvailabilities",
        attributes: { availableInNewTerritories: true },
        relationships: {
          availableTerritories: { data: territories.map((id) => ({ type: "territories", id })) },
          inAppPurchase: { data: { type: "inAppPurchases", id: appleProduct.id } },
        },
      },
    }),
  });
}

async function applePriceSchedule(config: ReturnType<typeof appleConfig>, appleProduct: any): Promise<any | null> {
  try {
    const response = await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}/iapPriceSchedule`);
    return response.data || null;
  } catch (error) {
    if (String(error).includes("failed with 404")) return null;
    throw error;
  }
}

async function appleManualPrices(config: ReturnType<typeof appleConfig>, scheduleId: string): Promise<any[]> {
  const query = new URLSearchParams({
    "filter[territory]": APPLE_TERRITORY,
    include: "inAppPurchasePricePoint",
    "fields[inAppPurchasePricePoints]": "customerPrice,territory",
    limit: "200",
  });
  const response = await appleRequest(config, `/v1/inAppPurchasePriceSchedules/${scheduleId}/manualPrices?${query}`);
  return [
    ...asArray(response.data),
    ...asArray(response.included).filter((entry) => entry.type === "inAppPurchasePricePoints"),
  ];
}

function pricePointsFromManualPrices(prices: any[]): unknown[] {
  return prices
    .filter((entry) => entry.type === "inAppPurchasePricePoints")
    .map((entry) => entry.attributes?.customerPrice);
}

async function ensureApplePriceSchedule(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<void> {
  const schedule = await applePriceSchedule(config, appleProduct);
  const existingPrices = schedule?.id ? pricePointsFromManualPrices(await appleManualPrices(config, schedule.id)) : [];
  if (existingPrices.some((price) => priceMatches(price, product.cadPrice))) return;
  if (existingPrices.length) {
    throw new Error(`${product.productId} has an existing Canadian price that does not match ${product.cadPrice}.`);
  }
  if (!apply) throw new Error(`${product.productId} has no ${product.cadPrice} Canadian App Store price.`);

  const query = new URLSearchParams({
    "filter[territory]": APPLE_TERRITORY,
    "fields[inAppPurchasePricePoints]": "customerPrice,territory",
    limit: "8000",
  });
  const pricePoints = asArray((await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}/pricePoints?${query}`)).data);
  const pricePoint = pricePoints.find((point) => priceMatches(point.attributes?.customerPrice, product.cadPrice));
  if (!pricePoint?.id) throw new Error(`App Store Connect has no ${product.cadPrice} Canadian price point for ${product.productId}.`);

  // Apple requires an inline resource ID in the literal `${local-id}` form.
  // It uses the price-schedule resource shape, even for the first price.
  const priceId = `\${themePrice${appleProduct.id}}`;
  await appleRequest(config, "/v1/inAppPurchasePriceSchedules", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "inAppPurchasePriceSchedules",
        relationships: {
          inAppPurchase: { data: { type: "inAppPurchases", id: appleProduct.id } },
          baseTerritory: { data: { type: "territories", id: APPLE_TERRITORY } },
          manualPrices: { data: [{ type: "inAppPurchasePrices", id: priceId }] },
        },
      },
      included: [{
        type: "inAppPurchasePrices",
        id: priceId,
        attributes: { startDate: null },
        relationships: {
          inAppPurchaseV2: { data: { type: "inAppPurchases", id: appleProduct.id } },
          inAppPurchasePricePoint: { data: { type: "inAppPurchasePricePoints", id: pricePoint.id } },
        },
      }],
    }),
  });
  await verifyApplePrice(config, appleProduct, product);
}

async function verifyApplePrice(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<void> {
  const schedule = await applePriceSchedule(config, appleProduct);
  if (!schedule?.id) throw new Error(`${product.productId} has no App Store price schedule.`);
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const customerPrices = pricePointsFromManualPrices(await appleManualPrices(config, schedule.id));
    if (customerPrices.some((price) => priceMatches(price, product.cadPrice))) return;
    if (attempt < 6) await sleep(750);
  }
  throw new Error(`${product.productId} is not priced at ${product.cadPrice} in Canada.`);
}

async function verifyAppleReviewReadiness(config: ReturnType<typeof appleConfig>, appleProduct: any, product: ThemeProduct): Promise<void> {
  const response = await appleRequest(config, `/v2/inAppPurchases/${appleProduct.id}?fields[inAppPurchases]=state`);
  const state = String(response.data?.attributes?.state || "");
  if (!state || state === "MISSING_METADATA") {
    throw new Error(`${product.productId} is still missing App Store review metadata.`);
  }
  if (state !== "APPROVED") {
    console.warn(`[themes:ios] ${product.productId} is configured but not live yet (Apple state: ${state}; submit for App Review).`);
  }
}

async function provisionApple(): Promise<void> {
  const config = appleConfig();
  const app = await appleFindApp(config);
  const listPath = `/v1/apps/${app.id}/inAppPurchasesV2?limit=200&fields[inAppPurchases]=name,productId,inAppPurchaseType,state,familySharable,reviewNote`;
  const existing = await appleListAll(config, listPath);
  const byProductId = new Map(existing.map((product) => [product.attributes?.productId, product]));
  const missing = selectedThemeProducts.filter((product) => !byProductId.has(product.productId));
  const territories = await appleTerritoryIds(config);

  console.log(`[themes:ios] ${existing.length} existing IAPs; ${missing.length} theme products ${apply ? "to create" : "missing"}.`);
  for (const product of missing) {
    if (!apply) continue;
    console.log(`[themes:ios] creating ${product.productId}`);
    const created = await appleRequest(config, "/v2/inAppPurchases", { method: "POST", body: JSON.stringify(appleCreateProduct(app.id, product)) });
    byProductId.set(product.productId, created.data);
  }

  let failures = 0;
  for (const product of selectedThemeProducts) {
    const appleProduct = byProductId.get(product.productId);
    try {
      if (!appleProduct?.id) throw new Error("product is missing");
      if (appleProduct.attributes?.inAppPurchaseType !== "NON_CONSUMABLE") throw new Error("must be a non-consumable IAP");
      if (appleProduct.attributes?.familySharable === true) throw new Error("must not be family sharable");
      await ensureAppleReviewNote(config, appleProduct, product);
      const version = await ensureAppleLocalization(config, appleProduct, product);
      if (version) await ensureAppleVersionImage(config, version, product);
      await ensureAppleReviewScreenshot(config, appleProduct, product);
      await ensureAppleAvailability(config, appleProduct, product, territories);
      await ensureApplePriceSchedule(config, appleProduct, product);
      await verifyAppleReviewReadiness(config, appleProduct, product);
      console.log(`[themes:ios] verified ${product.productId}`);
    } catch (error) {
      failures += 1;
      console.error(`[themes:ios] ${product.productId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures) throw new Error(`iOS theme catalog has ${failures} invalid products.`);
}

async function playConfig(): Promise<{ packageName: string; token: string }> {
  const packageName = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
  const keyPath = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
  if (!fs.existsSync(keyPath)) throw new Error(`Google Play service account not found: ${keyPath}`);
  const auth = new GoogleAuth({ keyFile: keyPath, scopes: [PLAY_SCOPE] });
  const client = await auth.getClient();
  const result = await client.getAccessToken();
  const token = typeof result === "string" ? result : result?.token;
  if (!token) throw new Error("Google Play service account did not issue an access token.");
  return { packageName, token };
}

async function playRequest(config: Awaited<ReturnType<typeof playConfig>>, pathname: string, init: RequestInit = {}, retry = 4): Promise<Json> {
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(config.packageName)}`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= retry; attempt += 1) {
    try {
      const response = await fetch(`${base}${pathname}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${config.token}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers || {}),
        },
      });
      const text = await response.text();
      const body = text ? JSON.parse(text) : {};
      if (response.ok) return body;
      if ((response.status === 429 || response.status >= 500) && attempt < retry) {
        await sleep(attempt * 1_250);
        continue;
      }
      throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
    } catch (error) {
      lastError = error;
      if (attempt < retry) await sleep(attempt * 1_250);
    }
  }
  throw lastError;
}

async function listPlayProducts(config: Awaited<ReturnType<typeof playConfig>>): Promise<any[]> {
  const products: any[] = [];
  let token = "";
  do {
    const query = new URLSearchParams({ pageSize: "1000" });
    if (token) query.set("pageToken", token);
    const page = await playRequest(config, `/oneTimeProducts?${query}`);
    products.push(...asArray(page.oneTimeProducts));
    token = String(page.nextPageToken || "");
  } while (token);
  return products;
}

async function playPriceConversions(config: Awaited<ReturnType<typeof playConfig>>): Promise<Map<string, Json>> {
  const prices = [...new Set(selectedThemeProducts.map((product) => product.cadPrice))];
  const conversions = new Map<string, Json>();
  for (const price of prices) {
    const conversion = await playRequest(config, "/pricing:convertRegionPrices", {
      method: "POST",
      body: JSON.stringify({ price: cadMoney(price) }),
    });
    if (!conversion.regionVersion?.version || !conversion.convertedOtherRegionsPrice || !conversion.convertedRegionPrices) {
      throw new Error(`Google Play did not return regional pricing for ${price}.`);
    }
    conversions.set(price, conversion);
  }
  return conversions;
}

function playProduct(config: Awaited<ReturnType<typeof playConfig>>, product: ThemeProduct, conversion: Json): Json {
  const regional = Object.values(conversion.convertedRegionPrices as Record<string, Json>).map((entry) => ({
    regionCode: entry.regionCode,
    price: entry.price,
    availability: "AVAILABLE",
  }));
  return {
    packageName: config.packageName,
    productId: product.productId,
    // Google Play requires the app's configured default-language listing.
    listings: [{ languageCode: PLAY_DEFAULT_LOCALE, title: `Fasti Theme: ${product.label}`, description: product.description }],
    purchaseOptions: [{
      purchaseOptionId: PLAY_PURCHASE_OPTION_ID,
      buyOption: { multiQuantityEnabled: false, legacyCompatible: true },
      regionalPricingAndAvailabilityConfigs: regional,
      newRegionsConfig: {
        usdPrice: conversion.convertedOtherRegionsPrice.usdPrice,
        eurPrice: conversion.convertedOtherRegionsPrice.eurPrice,
        availability: "AVAILABLE",
      },
    }],
  };
}

function playProductIssue(product: any): string | null {
  const option = asArray(product.purchaseOptions).find((candidate) => candidate.purchaseOptionId === PLAY_PURCHASE_OPTION_ID);
  if (!option) return "missing buy purchase option";
  if (!option.buyOption?.legacyCompatible) return "buy purchase option is not legacy-compatible";
  if (option.state !== "ACTIVE") return `buy purchase option is ${option.state || "missing"}`;
  if (!asArray(product.listings).some((listing) => listing.languageCode === PLAY_DEFAULT_LOCALE && listing.title && listing.description)) return `missing ${PLAY_DEFAULT_LOCALE} listing`;
  return null;
}

async function provisionPlay(): Promise<void> {
  const config = await playConfig();
  let products = await listPlayProducts(config);
  let byProductId = new Map(products.map((product) => [product.productId, product]));
  const missing = selectedThemeProducts.filter((product) => !byProductId.has(product.productId));
  console.log(`[themes:android] ${products.length} existing one-time products; ${missing.length} theme products ${apply ? "to create" : "missing"}.`);

  if (apply && missing.length) {
    const conversions = await playPriceConversions(config);
    const regionVersion = conversions.values().next().value?.regionVersion;
    if (!regionVersion?.version) throw new Error("Google Play did not return a regions version.");
    const requests = missing.map((product) => ({
      oneTimeProduct: playProduct(config, product, conversions.get(product.cadPrice)!),
      updateMask: "listings,purchaseOptions",
      allowMissing: true,
      regionsVersion: { version: regionVersion.version },
      latencyTolerance: PLAY_LATENCY,
    }));
    console.log(`[themes:android] creating ${requests.length} one-time products`);
    await playRequest(config, "/oneTimeProducts:batchUpdate", { method: "POST", body: JSON.stringify({ requests }) });
    products = await listPlayProducts(config);
    byProductId = new Map(products.map((product) => [product.productId, product]));
  }

  const inactive = selectedThemeProducts
    .map((definition) => ({ definition, product: byProductId.get(definition.productId) }))
    .filter(({ product }) => product && asArray(product.purchaseOptions).find((option) => option.purchaseOptionId === PLAY_PURCHASE_OPTION_ID)?.state !== "ACTIVE");
  if (apply && inactive.length) {
    console.log(`[themes:android] activating ${inactive.length} buy purchase options`);
    await playRequest(config, "/oneTimeProducts/-/purchaseOptions:batchUpdateStates", {
      method: "POST",
      body: JSON.stringify({
        requests: inactive.map(({ definition }) => ({
          activatePurchaseOptionRequest: {
            packageName: config.packageName,
            productId: definition.productId,
            purchaseOptionId: PLAY_PURCHASE_OPTION_ID,
            latencyTolerance: PLAY_LATENCY,
          },
        })),
      }),
    });
    products = await listPlayProducts(config);
    byProductId = new Map(products.map((product) => [product.productId, product]));
  }

  let failures = 0;
  for (const definition of selectedThemeProducts) {
    const actual = byProductId.get(definition.productId);
    const issue = actual ? playProductIssue(actual) : "product is missing";
    if (issue) {
      failures += 1;
      console.error(`[themes:android] ${definition.productId}: ${issue}`);
    } else {
      console.log(`[themes:android] verified ${definition.productId}`);
    }
  }
  if (failures) throw new Error(`Android theme catalog has ${failures} invalid products.`);
}

async function main(): Promise<void> {
  const range = selectedThemeProducts.length === themeProducts.length ? "" : `, range ${offset}-${offset + selectedThemeProducts.length - 1}`;
  console.log(`[themes:stores] ${apply ? "provisioning" : "checking"} ${selectedThemeProducts.length} permanent theme products (${platform}${range}).`);
  if (platform === "all" || platform === "ios") await provisionApple();
  if (platform === "all" || platform === "android") await provisionPlay();
  console.log(`[themes:stores] ${apply ? "provisioning completed" : "verification passed"}.`);
}

await main();
