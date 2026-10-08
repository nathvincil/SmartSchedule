#!/usr/bin/env node

/**
 * Provisions the initial Fasti PPP subscription pilot.
 *
 * Default mode is read-only. Use --apply only when the regional price schedule
 * below is intentional. The app never uses this file to invent a live charge;
 * StoreKit and Google Play remain the billing authorities.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false, quiet: true });
}

const args = new Set(process.argv.slice(2));
const apply = args.has("--apply");
if (args.has("--help")) {
  console.log("Use --check (default) or --apply to verify/provision the BR/IN subscription PPP pilot.");
  process.exit(0);
}
if ([...args].some((arg) => !["--apply", "--check", "--help"].includes(arg))) {
  throw new Error("Use --check (default) or --apply.");
}

const APPLE_API = "https://api.appstoreconnect.apple.com";
const APPLE_BUNDLE_ID = process.env.IOS_BUNDLE_ID || "com.getfasti.app";
const PLAY_API = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const PLAY_PACKAGE = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_LATENCY = "PRODUCT_UPDATE_LATENCY_TOLERANCE_LATENCY_SENSITIVE";
const APPLE_START_DATE = process.env.FASTI_PPP_START_DATE || new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

// These are intentionally local price points, not a runtime discount.
const PILOT = [
  { productId: "fasti_plus_monthly", basePlanId: "fasti-plus-monthly", appleTerritory: "BRA", playRegion: "BR", currencyCode: "BRL", units: 19, nanos: 900_000_000 },
  { productId: "fasti_plus_yearly", basePlanId: "fasti-plus-yearly", appleTerritory: "BRA", playRegion: "BR", currencyCode: "BRL", units: 199, nanos: 900_000_000 },
  { productId: "fasti_pro_quarterly", basePlanId: "fasti-pro-quarterly", appleTerritory: "BRA", playRegion: "BR", currencyCode: "BRL", units: 99, nanos: 900_000_000 },
  { productId: "fasti_plus_monthly", basePlanId: "fasti-plus-monthly", appleTerritory: "IND", playRegion: "IN", currencyCode: "INR", units: 299, nanos: 0 },
  { productId: "fasti_plus_yearly", basePlanId: "fasti-plus-yearly", appleTerritory: "IND", playRegion: "IN", currencyCode: "INR", units: 2_999, nanos: 0 },
  { productId: "fasti_pro_quarterly", basePlanId: "fasti-pro-quarterly", appleTerritory: "IND", playRegion: "IN", currencyCode: "INR", units: 1_499, nanos: 0 },
];

function asArray(value) { return Array.isArray(value) ? value : []; }
function number(value) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : null; }
function moneyValue(money) { return number(money?.units) == null ? null : Number(money.units) + Number(money.nanos || 0) / 1e9; }
function targetValue(target) { return target.units + target.nanos / 1e9; }
function sameMoney(actual, target) { return actual?.currencyCode === target.currencyCode && Math.abs(moneyValue(actual) - targetValue(target)) < 0.00001; }
function targetMoney(target) { return { currencyCode: target.currencyCode, units: String(target.units), ...(target.nanos ? { nanos: target.nanos } : {}) }; }
function errorDetail(body) {
  const errors = asArray(body?.errors).map((entry) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | "));
  return errors.length ? errors.join("; ") : JSON.stringify(body || {});
}

function base64url(value) { return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
function appleConfig() {
  const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
  const issuerId = String(process.env.APP_STORE_CONNECT_ISSUER_ID || "").trim();
  const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
  if (!issuerId) throw new Error("Missing APP_STORE_CONNECT_ISSUER_ID.");
  if (!fs.existsSync(p8Path)) throw new Error(`App Store Connect API key not found: ${p8Path}`);
  return { keyId, issuerId, privateKey: fs.readFileSync(p8Path, "utf8") };
}
function appleToken(config) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iss: config.issuerId, aud: "appstoreconnect-v1", exp: Math.floor(Date.now() / 1000) + 15 * 60 }));
  const input = `${header}.${payload}`;
  return `${input}.${base64url(crypto.sign("sha256", Buffer.from(input), { key: config.privateKey, dsaEncoding: "ieee-p1363" }))}`;
}
async function appleRequest(config, pathname, init = {}) {
  const attempts = apply ? 1 : 5;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response;
    try {
      response = await fetch(pathname.startsWith("http") ? pathname : `${APPLE_API}${pathname}`, {
        ...init,
        headers: { Authorization: `Bearer ${appleToken(config)}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
      });
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_250));
        continue;
      }
      throw error;
    }
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (response.ok) return body;
    if (attempt < attempts && (response.status === 429 || response.status >= 500)) {
      await new Promise((resolve) => setTimeout(resolve, response.status === 429 ? attempt * 5_000 : attempt * 1_250));
      continue;
    }
    throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
  }
  throw lastError || new Error(`${init.method || "GET"} ${pathname} failed without a response.`);
}
async function appleAll(config, pathname) {
  const rows = [];
  let next = pathname;
  while (next) {
    const page = await appleRequest(config, next);
    rows.push(...asArray(page.data));
    next = typeof page.links?.next === "string" ? page.links.next : "";
  }
  return rows;
}
async function appleSubscriptionMap(config) {
  const app = (await appleRequest(config, `/v1/apps?filter[bundleId]=${encodeURIComponent(APPLE_BUNDLE_ID)}&limit=1`)).data?.[0];
  if (!app?.id) throw new Error(`App Store Connect has no app with bundle ID ${APPLE_BUNDLE_ID}.`);
  const map = new Map();
  for (const group of await appleAll(config, `/v1/apps/${app.id}/subscriptionGroups?limit=50`)) {
    for (const subscription of await appleAll(config, `/v1/subscriptionGroups/${group.id}/subscriptions?limit=100`)) {
      map.set(subscription.attributes?.productId, subscription);
    }
  }
  return map;
}
function applePriceRows(response) {
  return asArray(response.data).map((row) => {
    const pointId = row.relationships?.subscriptionPricePoint?.data?.id;
    const point = asArray(response.included).find((entry) => entry.type === "subscriptionPricePoints" && entry.id === pointId);
    return { row, point };
  });
}
async function provisionApple() {
  const config = appleConfig();
  const subscriptions = await appleSubscriptionMap(config);
  for (const target of PILOT) {
    const subscription = subscriptions.get(target.productId);
    if (!subscription?.id) throw new Error(`App Store Connect is missing ${target.productId}.`);
    const points = await appleAll(config, `/v1/subscriptions/${subscription.id}/pricePoints?filter[territory]=${target.appleTerritory}&limit=800`);
    const pricePoint = points.find((entry) => Math.abs(Number(entry.attributes?.customerPrice) - targetValue(target)) < 0.00001);
    if (!pricePoint?.id) throw new Error(`App Store Connect has no ${target.currencyCode} price point ${targetValue(target)} for ${target.productId}.`);
    const rows = applePriceRows(await appleRequest(config, `/v1/subscriptions/${subscription.id}/prices?include=subscriptionPricePoint&filter[territory]=${target.appleTerritory}&limit=20`));
    const current = rows.find(({ row }) => row.attributes?.startDate == null) || rows[0] || {};
    const scheduled = rows.find(({ row, point }) => row.attributes?.startDate != null && Math.abs(Number(point?.attributes?.customerPrice) - targetValue(target)) < 0.00001);
    const actual = current.point?.attributes?.customerPrice == null ? null : { currencyCode: target.currencyCode, units: Number(current.point.attributes.customerPrice) };
    const matches = actual != null && Math.abs(moneyValue(actual) - targetValue(target)) < 0.00001;
    console.log(`[ppp:apple] ${target.productId} ${target.appleTerritory}: ${current.point?.attributes?.customerPrice || "missing"} → ${targetValue(target)} ${target.currencyCode}${matches ? " (ok)" : scheduled ? ` (scheduled ${scheduled.row.attributes.startDate})` : ""}`);
    if (matches || scheduled || !apply) continue;
    const planType = current.row?.attributes?.planType || "MONTHLY";
    await appleRequest(config, "/v1/subscriptionPrices", {
      method: "POST",
      body: JSON.stringify({ data: {
        type: "subscriptionPrices",
        // preserveCurrentPrice=false makes this an actual price change for
        // existing subscribers too; the pilot is a lower-price adjustment.
        attributes: { startDate: APPLE_START_DATE, planType, preserveCurrentPrice: false },
        relationships: {
          subscription: { data: { type: "subscriptions", id: subscription.id } },
          subscriptionPricePoint: { data: { type: "subscriptionPricePoints", id: pricePoint.id } },
        },
      } }),
    });
    console.log(`[ppp:apple] applied ${target.productId} ${target.appleTerritory}`);
  }
}

async function playConfig() {
  const keyPath = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
  if (!fs.existsSync(keyPath)) throw new Error(`Google Play service account not found: ${keyPath}`);
  const auth = new GoogleAuth({ keyFile: keyPath, scopes: [PLAY_SCOPE] });
  const client = await auth.getClient();
  const tokenResult = await client.getAccessToken();
  const token = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
  if (!token) throw new Error("Google Play service account did not issue an access token.");
  return { token };
}
async function playRequest(config, pathname, init = {}) {
  const attempts = apply ? 1 : 5;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    let response;
    try {
      response = await fetch(`${PLAY_API}/${encodeURIComponent(PLAY_PACKAGE)}${pathname}`, {
        ...init,
        headers: { Authorization: `Bearer ${config.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      });
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_250));
        continue;
      }
      throw error;
    }
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (response.ok) return body;
    if (attempt < attempts && (response.status === 429 || response.status >= 500)) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_250));
      continue;
    }
    throw new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${errorDetail(body)}`);
  }
  throw lastError || new Error(`${init.method || "GET"} ${pathname} failed without a response.`);
}
async function playRegionsVersion(config) {
  const conversion = await playRequest(config, "/pricing:convertRegionPrices", { method: "POST", body: JSON.stringify({ price: { currencyCode: "CAD", units: "1" } }) });
  const version = conversion?.regionVersion?.version;
  if (!version) throw new Error("Google Play did not return a regions version.");
  return version;
}
async function provisionGoogle() {
  const config = await playConfig();
  const regionsVersion = apply ? await playRegionsVersion(config) : null;
  for (const target of PILOT) {
    const body = await playRequest(config, `/subscriptions/${encodeURIComponent(target.productId)}`);
    const basePlan = asArray(body.basePlans).find((candidate) => candidate.basePlanId === target.basePlanId);
    if (!basePlan || basePlan.state !== "ACTIVE") throw new Error(`Google Play ${target.productId}/${target.basePlanId} is missing or not ACTIVE.`);
    const current = asArray(basePlan.regionalConfigs).find((entry) => entry.regionCode === target.playRegion);
    const targetPrice = targetMoney(target);
    const matches = sameMoney(current?.price, targetPrice);
    console.log(`[ppp:google] ${target.productId} ${target.playRegion}: ${current?.price ? `${moneyValue(current.price)} ${current.price.currencyCode}` : "missing"} → ${targetValue(target)} ${target.currencyCode}${matches ? " (ok)" : ""}`);
    if (matches || !apply) continue;
    const nextBasePlan = {
      ...basePlan,
      regionalConfigs: asArray(basePlan.regionalConfigs).map((entry) => entry.regionCode === target.playRegion ? { ...entry, newSubscriberAvailability: true, price: targetPrice } : entry),
    };
    const query = new URLSearchParams({ updateMask: "basePlans", "regionsVersion.version": regionsVersion, latencyTolerance: PLAY_LATENCY });
    await playRequest(config, `/subscriptions/${encodeURIComponent(target.productId)}?${query}`, {
      method: "PATCH",
      body: JSON.stringify({ ...body, basePlans: asArray(body.basePlans).map((entry) => entry.basePlanId === target.basePlanId ? nextBasePlan : entry) }),
    });
    console.log(`[ppp:google] applied ${target.productId} ${target.playRegion}`);
  }
}

console.log(`[ppp] ${apply ? "applying" : "checking"} BR/IN Plus regional prices`);
await provisionApple();
await provisionGoogle();
console.log(`[ppp] ${apply ? "provisioning" : "verification"} completed`);
