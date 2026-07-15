#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { GoogleAuth } from "google-auth-library";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const packageName = process.env.ANDROID_PACKAGE_NAME || "com.getfasti.app";
const keyFile = path.resolve(
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"),
);
const verifyOnly = process.argv.includes("--verify");

const plans = [
  { productId: "fasti_plus_monthly", basePlanId: "fasti-plus-monthly", offerId: "trial-7d", days: 7 },
  { productId: "fasti_pro_monthly", basePlanId: "fasti-pro-monthly", offerId: "trial-7d", days: 7 },
  { productId: "fasti_plus_yearly", basePlanId: "fasti-plus-yearly", offerId: "trial-14d", days: 14 },
  { productId: "fasti_pro_yearly", basePlanId: "fasti-pro-yearly", offerId: "trial-14d", days: 14 },
];

if (!fs.existsSync(keyFile)) throw new Error(`Google Play service account not found: ${keyFile}`);

const auth = new GoogleAuth({
  keyFile,
  scopes: ["https://www.googleapis.com/auth/androidpublisher"],
});
const authClient = await auth.getClient();
const tokenResult = await authClient.getAccessToken();
const accessToken = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
if (!accessToken) throw new Error("Google Play service account did not issue an access token.");

const apiBase = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`;

async function request(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`${init.method || "GET"} ${url} failed with ${response.status}`);
    error.body = body;
    throw error;
  }
  return body;
}

async function currentRegionsVersion() {
  // This endpoint returns Play's current region-set version without changing prices.
  const conversion = await request(`${apiBase}/pricing:convertRegionPrices`, {
    method: "POST",
    body: JSON.stringify({ price: { currencyCode: "CAD", units: "1" } }),
  });
  const version = conversion?.regionVersion?.version;
  if (!version) throw new Error("Google Play did not return a subscriptions regions version.");
  return version;
}

function freeTrialOffer(plan, basePlan) {
  const regions = Array.isArray(basePlan?.regionalConfigs) ? basePlan.regionalConfigs : [];
  if (!regions.length) throw new Error(`${plan.productId}/${plan.basePlanId} has no regional pricing configuration.`);

  return {
    phases: [{
      duration: `P${plan.days}D`,
      recurrenceCount: 1,
      regionalConfigs: regions.map(({ regionCode }) => ({ regionCode, free: {} })),
      // Cover any regions that Play adds after this offer is created as well.
      otherRegionsConfig: { free: {} },
    }],
    // A person gets one acquisition trial across Fasti, not one per plan or tier.
    targeting: { acquisitionRule: { scope: { anySubscriptionInApp: {} } } },
    regionalConfigs: regions.map(({ regionCode }) => ({ regionCode, newSubscriberAvailability: true })),
    otherRegionsConfig: { otherRegionsNewSubscriberAvailability: true },
    offerTags: [{ tag: `free-trial-${plan.days}d` }],
  };
}

function trialConfigurationProblems(offer, plan) {
  const problems = [];
  if (!offer) return ["offer is missing"];
  const phase = offer?.phases?.find((candidate) => candidate?.duration === `P${plan.days}D`);
  if (!phase) problems.push(`free phase is not P${plan.days}D`);
  if (Number(phase?.recurrenceCount) !== 1) problems.push("free phase must run exactly once");
  if (!phase?.regionalConfigs?.length || phase.regionalConfigs.some((config) => !config?.free)) problems.push("free phase is not enabled in every configured region");
  if (!offer?.targeting?.acquisitionRule?.scope?.anySubscriptionInApp) problems.push("acquisition eligibility is not scoped across the app");
  if (!offer?.regionalConfigs?.length || offer.regionalConfigs.some((config) => config?.newSubscriberAvailability !== true)) problems.push("new-subscriber availability is not enabled in every configured region");
  if (offer?.otherRegionsConfig?.otherRegionsNewSubscriberAvailability !== true) problems.push("new-subscriber availability is disabled for future regions");
  if (!offer?.offerTags?.some(({ tag }) => tag === `free-trial-${plan.days}d`)) problems.push("expected RevenueCat offer tag is missing");
  return problems;
}

async function listOffers(plan) {
  const url = `${apiBase}/subscriptions/${encodeURIComponent(plan.productId)}/basePlans/${encodeURIComponent(plan.basePlanId)}/offers`;
  return (await request(url))?.subscriptionOffers || [];
}

const regionsVersion = await currentRegionsVersion();
let failures = 0;

for (const plan of plans) {
  const base = await request(`${apiBase}/subscriptions/${encodeURIComponent(plan.productId)}`);
  const basePlan = base?.basePlans?.find((candidate) => candidate?.basePlanId === plan.basePlanId);
  if (!basePlan || basePlan.state !== "ACTIVE") throw new Error(`${plan.productId}/${plan.basePlanId} must be an active Play base plan.`);

  const offers = await listOffers(plan);
  const expected = offers.find((offer) => offer?.offerId === plan.offerId);
  const problems = trialConfigurationProblems(expected, plan);
  if (expected?.state === "ACTIVE" && problems.length === 0) {
    console.log(`[trials:play] ${plan.productId}: active ${plan.days}-day trial is already configured.`);
    continue;
  }
  if (verifyOnly) {
    const detail = expected?.state !== "ACTIVE" ? `offer state is ${expected?.state || "missing"}` : problems.join("; ");
    console.error(`[trials:play] ${plan.productId}: invalid ${plan.days}-day free trial (${detail}).`);
    failures += 1;
    continue;
  }

  const offerUrl = `${apiBase}/subscriptions/${encodeURIComponent(plan.productId)}/basePlans/${encodeURIComponent(plan.basePlanId)}/offers`;
  if (!expected) {
    const query = new URLSearchParams({ offerId: plan.offerId, "regionsVersion.version": regionsVersion });
    console.log(`[trials:play] creating ${plan.days}-day trial for ${plan.productId}`);
    await request(`${offerUrl}?${query}`, { method: "POST", body: JSON.stringify(freeTrialOffer(plan, basePlan)) });
  } else if (problems.length) {
    throw new Error(`${plan.productId}/${plan.offerId} exists but is misconfigured: ${problems.join("; ")}. Fix or replace it in Play Console before activating.`);
  }

  console.log(`[trials:play] activating ${plan.days}-day trial for ${plan.productId}`);
  await request(`${offerUrl}/${encodeURIComponent(plan.offerId)}:activate`, { method: "POST", body: "{}" });
}

if (failures) process.exitCode = 1;
