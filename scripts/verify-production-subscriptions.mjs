#!/usr/bin/env node

/**
 * Read-only production subscription/catalog verification.
 *
 * This is intentionally a release gate: a native/web release must not be
 * built when the local tier policy, App Store, Google Play, or RevenueCat
 * catalog has drifted apart. The script never provisions or changes products.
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
  if (fs.existsSync(fullPath)) Object.assign(process.env, dotenv.parse(fs.readFileSync(fullPath, "utf8")));
}

const APPLE_API = "https://api.appstoreconnect.apple.com";
const APPLE_TERRITORY = "CAN";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PACKAGE_NAME = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const BUNDLE_ID = process.env.IOS_BUNDLE_ID || "com.getfasti.app";

const subscriptions = [
  { tier: "plus", interval: "monthly", productId: "fasti_plus_monthly", cad: 6.99, period: "ONE_MONTH", appleTrial: "ONE_WEEK", androidBasePlan: "fasti-plus-monthly", androidOffer: "trial-7d", androidDays: 7 },
  { tier: "plus", interval: "yearly", productId: "fasti_plus_yearly", cad: 59.99, period: "ONE_YEAR", appleTrial: "TWO_WEEKS", androidBasePlan: "fasti-plus-yearly", androidOffer: "trial-14d", androidDays: 14 },
  { tier: "pro", interval: "monthly", productId: "fasti_pro_monthly", cad: 13.99, period: "ONE_MONTH", appleTrial: "ONE_WEEK", androidBasePlan: "fasti-pro-monthly", androidOffer: "trial-7d", androidDays: 7 },
  { tier: "pro", interval: "quarterly", productId: "fasti_pro_quarterly", cad: 34.99, period: "THREE_MONTHS", appleTrial: null, androidBasePlan: "fasti-pro-quarterly", androidOffer: null, androidDays: null },
  { tier: "pro", interval: "yearly", productId: "fasti_pro_yearly", cad: 119.99, period: "ONE_YEAR", appleTrial: "TWO_WEEKS", androidBasePlan: "fasti-pro-yearly", androidOffer: "trial-14d", androidDays: 14 },
];

function fail(message) {
  throw new Error(message);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nearlyEqual(actual, expected) {
  return actual != null && Math.abs(actual - expected) < 0.00001;
}

function clean(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

function requiredEnv(name) {
  const value = clean(process.env[name]);
  if (!value) fail(`Missing ${name}.`);
  return value;
}

function base64url(value) {
  return Buffer.from(value).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function appleConfig() {
  const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
  const issuerId = requiredEnv("APP_STORE_CONNECT_ISSUER_ID");
  const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
  if (!fs.existsSync(p8Path)) fail(`App Store Connect API key not found: ${p8Path}`);
  return { keyId, issuerId, privateKey: fs.readFileSync(p8Path, "utf8") };
}

function appleToken(config) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: config.issuerId,
    aud: "appstoreconnect-v1",
    exp: Math.floor(Date.now() / 1000) + 15 * 60,
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), { key: config.privateKey, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(signature)}`;
}

async function appleRequest(config, pathname) {
  const response = await fetch(pathname.startsWith("http") ? pathname : `${APPLE_API}${pathname}`, {
    headers: { Authorization: `Bearer ${appleToken(config)}`, Accept: "application/json" },
  });
  const text = await response.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) {
    const detail = asArray(body?.errors).map((entry) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | ")).join("; ");
    fail(`App Store Connect ${response.status} for ${pathname}: ${detail || JSON.stringify(body)}`);
  }
  return body;
}

async function appleListAll(config, pathname) {
  const rows = [];
  let next = pathname;
  while (next) {
    const page = await appleRequest(config, next);
    rows.push(...asArray(page.data));
    next = typeof page.links?.next === "string" ? page.links.next : "";
  }
  return rows;
}

async function verifyLocalTierPolicy() {
  const source = fs.readFileSync(path.join(root, "src", "lib", "tiers.ts"), "utf8");
  const billing = fs.readFileSync(path.join(root, "src", "lib", "billing.ts"), "utf8");
  const ppp = fs.readFileSync(path.join(root, "src", "lib", "pppPricing.ts"), "utf8");
  for (const plan of subscriptions) {
    if (plan.interval === "quarterly") {
      if (!billing.includes(plan.productId) || !ppp.includes('quarterly: "CA$34.99"')) fail("Local Pro quarterly product/price contract is missing or incorrect.");
      continue;
    }
    const start = source.indexOf(`  ${plan.tier}: {`);
    const end = source.indexOf("\n  },", start);
    if (start < 0 || end < 0) fail(`Local tier definition is missing ${plan.tier}.`);
    const block = source.slice(start, end);
    const expected = plan.interval === "monthly" ? `CA$${plan.cad.toFixed(2)}` : `CA$${plan.cad.toFixed(2)}`;
    const field = plan.interval === "monthly" ? "priceMonthly" : "priceYearly";
    if (!block.includes(`${field}: "${expected}"`)) {
      fail(`Local ${plan.tier} ${plan.interval} price does not match production contract (${expected}).`);
    }
  }
  console.log("[subscriptions:local] tier names, product IDs, and canonical CAD prices match.");
}

async function verifyRevenueCatOfferings() {
  const platforms = [
    ["iOS", clean(process.env.VITE_REVENUECAT_IOS_KEY), "ios"],
    ["Android", clean(process.env.VITE_REVENUECAT_ANDROID_KEY), "android"],
    ["Web", clean(process.env.VITE_REVENUECAT_WEB_KEY), "web"],
  ];
  const expected = new Set(subscriptions.map((plan) => plan.productId));
  const errors = [];
  for (const [label, key, platform] of platforms) {
    try {
      if (!key) fail(`Missing production RevenueCat ${label} public key.`);
      const userId = encodeURIComponent(`$RCAnonymousID:release-catalog-${platform}`);
      const response = await fetch(`https://api.revenuecat.com/v1/subscribers/${userId}/offerings`, {
        headers: { Authorization: `Bearer ${key}`, "X-Platform": platform },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) fail(`RevenueCat ${label} offerings request failed with ${response.status}.`);
      if (body.current_offering_id !== "default") fail(`RevenueCat ${label} Current offering is ${body.current_offering_id || "missing"}, expected default.`);
      const current = asArray(body.offerings).find((offering) => offering.identifier === "default");
      const products = new Set(asArray(current?.packages).map((pkg) => pkg.platform_product_identifier).filter(Boolean));
      const missing = [...expected].filter((productId) => !products.has(productId));
      if (missing.length) fail(`RevenueCat ${label} default offering is missing: ${missing.join(", ")}.`);
      const allowed = new Set([...expected, ...(platform === "web" ? ["fasti_upload_pack_2"] : [])]);
      const unexpected = [...products].filter((productId) => !allowed.has(productId));
      if (unexpected.length) fail(`RevenueCat ${label} default offering contains unexpected products: ${unexpected.join(", ")}.`);
      if (platform === "web" && !products.has("fasti_upload_pack_2")) fail("RevenueCat Web default offering is missing fasti_upload_pack_2.");
      if (products.size !== allowed.size) fail(`RevenueCat ${label} default offering has an unexpected product count.`);
      console.log(`[subscriptions:revenuecat] ${label}: default offering exposes all ${expected.size} paid products${platform === "web" ? " plus the upload pack" : ""}.`);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (errors.length) throw new Error(errors.join("\n- "));
}

async function verifyApple() {
  const config = appleConfig();
  const appQuery = new URLSearchParams({ "filter[bundleId]": BUNDLE_ID, limit: "1" });
  const app = (await appleRequest(config, `/v1/apps?${appQuery}`)).data?.[0];
  if (!app?.id) fail(`App Store Connect has no app with bundle ID ${BUNDLE_ID}.`);
  const groups = await appleListAll(config, `/v1/apps/${app.id}/subscriptionGroups?limit=50`);
  const subscriptionsByProduct = new Map();
  for (const group of groups) {
    const rows = await appleListAll(config, `/v1/subscriptionGroups/${group.id}/subscriptions?limit=100`);
    for (const row of rows) subscriptionsByProduct.set(row.attributes?.productId, row);
  }
  const levels = {};
  for (const plan of subscriptions) {
    const row = subscriptionsByProduct.get(plan.productId);
    if (!row?.id) fail(`App Store Connect is missing ${plan.productId}.`);
    if (row.attributes?.state !== "APPROVED") fail(`App Store Connect ${plan.productId} is ${row.attributes?.state || "missing"}, not APPROVED.`);
    if (row.attributes?.subscriptionPeriod !== plan.period) fail(`App Store Connect ${plan.productId} has period ${row.attributes?.subscriptionPeriod || "missing"}, expected ${plan.period}.`);
    levels[plan.tier] = Math.min(levels[plan.tier] ?? Infinity, Number(row.attributes?.groupLevel));

    const priceResponse = await appleRequest(config, `/v1/subscriptions/${row.id}/prices?include=subscriptionPricePoint&filter[territory]=${APPLE_TERRITORY}&limit=20`);
    const pricePoint = asArray(priceResponse.included).find((entry) => entry.type === "subscriptionPricePoints");
    if (!pricePoint || !nearlyEqual(number(pricePoint.attributes?.customerPrice), plan.cad)) {
      fail(`App Store Connect ${plan.productId} Canadian price is ${pricePoint?.attributes?.customerPrice || "missing"}, expected ${plan.cad.toFixed(2)}.`);
    }

    const offers = await appleListAll(config, `/v1/subscriptions/${row.id}/introductoryOffers?limit=200`);
    const matchingOffers = offers.filter((offer) => offer.attributes?.offerMode === "FREE_TRIAL"
      && Number(offer.attributes?.numberOfPeriods) === 1
      && offer.attributes?.duration === plan.appleTrial);
    if (plan.appleTrial == null) {
      if (offers.some((offer) => offer.attributes?.offerMode === "FREE_TRIAL")) fail(`App Store Connect ${plan.productId} has a free-trial introductory offer; quarterly must start billing immediately.`);
    } else {
      const expectedOfferCount = plan.appleTrial === "ONE_WEEK" ? 7 : 14;
      if (matchingOffers.length < 100) fail(`App Store Connect ${plan.productId} has only ${matchingOffers.length} territories with the ${expectedOfferCount}-day free trial.`);
    }
  }
  if (!(levels.pro < levels.plus)) fail("App Store Connect subscription group levels do not rank Pro above Plus.");
  console.log("[subscriptions:apple] all 5 subscriptions are approved and priced in Canada; existing plans have trial coverage and quarterly has no trial.");
}

async function playConfig() {
  const keyPath = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
  if (!fs.existsSync(keyPath)) fail(`Google Play service account not found: ${keyPath}`);
  const auth = new GoogleAuth({ keyFile: keyPath, scopes: [PLAY_SCOPE] });
  const client = await auth.getClient();
  const tokenResult = await client.getAccessToken();
  const token = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
  if (!token) fail("Google Play service account did not issue an access token.");
  return { token };
}

async function playRequest(config, pathname) {
  const response = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(PACKAGE_NAME)}${pathname}`, {
    headers: { Authorization: `Bearer ${config.token}` },
  });
  const text = await response.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!response.ok) fail(`Google Play ${response.status} for ${pathname}: ${body.error?.message || JSON.stringify(body)}`);
  return body;
}

function playMoney(price) {
  const units = Number(price?.units || 0);
  const nanos = Number(price?.nanos || 0);
  return Number.isFinite(units + nanos) ? units + nanos / 1e9 : null;
}

async function verifyGooglePlay() {
  const config = await playConfig();
  for (const plan of subscriptions) {
    const body = await playRequest(config, `/subscriptions/${encodeURIComponent(plan.productId)}`);
    const basePlan = asArray(body.basePlans).find((candidate) => candidate.basePlanId === plan.androidBasePlan);
    if (!basePlan || basePlan.state !== "ACTIVE") fail(`Google Play ${plan.productId}/${plan.androidBasePlan} is missing or not ACTIVE.`);
    if (asArray(basePlan.regionalConfigs).length < 100) fail(`Google Play ${plan.productId} has insufficient regional price coverage.`);
    const ca = basePlan.regionalConfigs.find((region) => region.regionCode === "CA");
    if (!ca || !nearlyEqual(playMoney(ca.price), plan.cad)) fail(`Google Play ${plan.productId} Canadian price is ${JSON.stringify(ca?.price || null)}, expected ${plan.cad.toFixed(2)} CAD.`);

    const offers = await playRequest(config, `/subscriptions/${encodeURIComponent(plan.productId)}/basePlans/${encodeURIComponent(plan.androidBasePlan)}/offers`);
    const activeOffers = asArray(offers.subscriptionOffers).filter((candidate) => candidate.state === "ACTIVE");
    if (plan.androidOffer == null) {
      const freeOffer = activeOffers.find((offer) => asArray(offer.phases).some((phase) => asArray(phase.regionalConfigs).some((config) => playMoney(config.price) === 0)));
      if (freeOffer) fail(`Google Play ${plan.productId}/${plan.androidBasePlan} has an active free offer; quarterly must start billing immediately.`);
    } else {
      const offer = activeOffers.find((candidate) => candidate.offerId === plan.androidOffer);
      const phase = offer?.phases?.find((candidate) => candidate.duration === `P${plan.androidDays}D` && Number(candidate.recurrenceCount) === 1 && asArray(candidate.regionalConfigs).length >= 100);
      if (!phase || !offer?.targeting?.acquisitionRule?.scope?.anySubscriptionInApp) fail(`Google Play ${plan.productId} does not have the active ${plan.androidDays}-day acquisition trial configured across regions.`);
    }
  }
  console.log("[subscriptions:google] all 5 base plans are active and priced in Canada; existing plans have acquisition trials and quarterly has no free offer.");
}

async function main() {
  console.log("[subscriptions] verifying production subscription catalogs (read-only)");
  const errors = [];
  for (const [label, check] of [
    ["local policy", verifyLocalTierPolicy],
    ["RevenueCat", verifyRevenueCatOfferings],
    ["App Store Connect", verifyApple],
    ["Google Play", verifyGooglePlay],
  ]) {
    try {
      await check();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (errors.length) throw new Error(`catalog gaps found:\n- ${errors.join("\n- ")}`);
  console.log("[subscriptions] verification passed");
}

main().catch((error) => {
  console.error(`[subscriptions] verification failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
