#!/usr/bin/env node

/**
 * Creates or verifies Fasti's permanent theme products in RevenueCat API v2.
 *
 * RevenueCat treats the same Apple/Google store identifier as a product per
 * connected app, so the 60 products in themeCatalog become 120 mappings here.
 * These are direct one-time products: do not add them to an Offering or a
 * subscription entitlement. The app retrieves them by identifier instead.
 *
 * Required environment:
 *   REVENUECAT_V2_SECRET_API_KEY  API v2 project-configuration secret key (`sk_...`)
 *   REVENUECAT_PROJECT_ID         RevenueCat project ID
 *   REVENUECAT_IOS_APP_ID         Connected App Store app ID
 *   REVENUECAT_ANDROID_APP_ID     Connected Google Play app ID
 *
 * Safe usage:
 *   npm run themes:revenuecat:check
 *   npm run themes:revenuecat:provision
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { ACCENT_META, PURCHASEABLE_THEMES, THEME_PRODUCT_IDS, type PurchasableTheme } from "../src/lib/themeCatalog";
import { loadProductionSecrets } from "./production-secrets.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}
loadProductionSecrets();

const rawArgs = process.argv.slice(2);
const validArgs = new Set(["--check", "--apply", "--ios", "--android", "--help"]);
if (rawArgs.some((arg) => !validArgs.has(arg))) {
  throw new Error("Use --check (default) or --apply, with optional --ios or --android.");
}
if (rawArgs.includes("--ios") && rawArgs.includes("--android")) {
  throw new Error("Choose at most one platform selector.");
}
if (rawArgs.includes("--help")) {
  console.log("Use --check (default) or --apply, with optional --ios or --android.");
  process.exit(0);
}

const apply = rawArgs.includes("--apply");
const target = rawArgs.includes("--ios") ? "ios" : rawArgs.includes("--android") ? "android" : "all";
const apiKey = String(process.env.REVENUECAT_V2_SECRET_API_KEY || "").trim();
const projectId = String(process.env.REVENUECAT_PROJECT_ID || "").trim();
const iosAppId = String(process.env.REVENUECAT_IOS_APP_ID || "").trim();
const androidAppId = String(process.env.REVENUECAT_ANDROID_APP_ID || "").trim();
const baseUrl = "https://api.revenuecat.com/v2";

if (!apiKey || !projectId || (target !== "android" && !iosAppId) || (target !== "ios" && !androidAppId)) {
  throw new Error(
    "RevenueCat API v2 configuration is required. Set REVENUECAT_V2_SECRET_API_KEY, REVENUECAT_PROJECT_ID, REVENUECAT_IOS_APP_ID, and REVENUECAT_ANDROID_APP_ID.",
  );
}
if (!/^sk_[A-Za-z0-9]+$/.test(apiKey)) {
  throw new Error("REVENUECAT_V2_SECRET_API_KEY must be a RevenueCat API v2 secret key (`sk_...`), not a public SDK key.");
}

type RevenueCatProduct = {
  id?: string;
  app_id?: string;
  appId?: string;
  store_identifier?: string;
  storeIdentifier?: string;
  type?: string;
};

type Target = {
  label: "iOS" | "Android";
  appId: string;
};

const targets: Target[] = [
  ...(target === "all" || target === "ios" ? [{ label: "iOS" as const, appId: iosAppId }] : []),
  ...(target === "all" || target === "android" ? [{ label: "Android" as const, appId: androidAppId }] : []),
];

function productName(theme: PurchasableTheme): string {
  return `${ACCENT_META[theme].label} Theme`;
}

async function request<T>(pathname: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const raw = await response.text();
  let body: any = null;
  try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
  if (!response.ok) {
    const detail = Array.isArray(body?.errors)
      ? body.errors.map((entry: any) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | ")).join("; ")
      : typeof body === "string" ? body : JSON.stringify(body || {});
    throw new Error(`RevenueCat ${response.status} ${response.statusText}: ${detail}`);
  }
  return body as T;
}

function pageItems(body: any): RevenueCatProduct[] {
  if (Array.isArray(body?.items)) return body.items;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body)) return body;
  return [];
}

function nextPagePath(body: any): string | null {
  const next = body?.next_page ?? body?.nextPage ?? null;
  const raw = typeof next === "string" ? next : next?.url || next?.path || null;
  if (!raw) return null;
  if (raw.startsWith(baseUrl)) return raw.slice(baseUrl.length);
  if (raw.startsWith("/v2/")) return raw.slice(3);
  return raw.startsWith("/") ? raw : null;
}

async function listProducts(): Promise<RevenueCatProduct[]> {
  const all: RevenueCatProduct[] = [];
  let next: string | null = `/projects/${encodeURIComponent(projectId)}/products?limit=200`;
  const visited = new Set<string>();
  while (next && !visited.has(next)) {
    visited.add(next);
    const page = await request<any>(next);
    all.push(...pageItems(page));
    next = nextPagePath(page);
  }
  return all;
}

function productAppId(product: RevenueCatProduct): string {
  return String(product.app_id || product.appId || "").trim();
}

function productStoreIdentifier(product: RevenueCatProduct): string {
  return String(product.store_identifier || product.storeIdentifier || "").trim();
}

async function createProduct(targetApp: Target, theme: PurchasableTheme): Promise<void> {
  await request(`/projects/${encodeURIComponent(projectId)}/products`, {
    method: "POST",
    body: JSON.stringify({
      app_id: targetApp.appId,
      store_identifier: THEME_PRODUCT_IDS[theme],
      type: "non_consumable",
      display_name: productName(theme),
    }),
  });
}

async function run(): Promise<void> {
  const products = await listProducts();
  let missingTotal = 0;
  for (const app of targets) {
    const existing = new Set(
      products
        .filter((product) => productAppId(product) === app.appId)
        .map(productStoreIdentifier)
        .filter(Boolean),
    );
    const missing = PURCHASEABLE_THEMES.filter((theme) => !existing.has(THEME_PRODUCT_IDS[theme]));
    missingTotal += missing.length;
    if (!missing.length) {
      console.log(`${app.label}: verified all ${PURCHASEABLE_THEMES.length} RevenueCat theme products.`);
      continue;
    }
    if (!apply) {
      console.error(`${app.label}: missing ${missing.length}/${PURCHASEABLE_THEMES.length}: ${missing.map((theme) => THEME_PRODUCT_IDS[theme]).join(", ")}`);
      continue;
    }
    for (const theme of missing) {
      await createProduct(app, theme);
      console.log(`${app.label}: created ${THEME_PRODUCT_IDS[theme]}`);
    }
  }
  if (missingTotal && !apply) process.exitCode = 1;
  if (apply) {
    // Re-read the API response rather than reporting success from POST responses.
    const refreshed = await listProducts();
    for (const app of targets) {
      const existing = new Set(refreshed.filter((product) => productAppId(product) === app.appId).map(productStoreIdentifier));
      const missing = PURCHASEABLE_THEMES.filter((theme) => !existing.has(THEME_PRODUCT_IDS[theme]));
      if (missing.length) throw new Error(`${app.label}: provisioning completed with ${missing.length} product(s) still absent.`);
      console.log(`${app.label}: verified all ${PURCHASEABLE_THEMES.length} RevenueCat theme products after provisioning.`);
    }
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
