#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  const fullPath = path.join(root, file);
  if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath, override: false });
}

const args = process.argv.slice(2);
const write = args.includes("--write");
const verifyRemote = args.includes("--verify-remote");
const includeEnglish = args.includes("--include-english");
const localeFilter = args.find((arg) => arg.startsWith("--locale="))?.slice("--locale=".length) || "";
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const versionString = args.find((arg) => !arg.startsWith("--")) || process.env.IOS_VERSION_STRING || packageJson.version;
const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
const bundleId = process.env.IOS_BUNDLE_ID || "com.getfasti.app";
const apiBase = "https://api.appstoreconnect.apple.com";
const TERMS_OF_USE_URL = "https://getfasti.com/terms";
let privateKey = "";

function fail(message) { throw new Error(`[appstore-listing] ${message}`); }
function count(value) { return [...String(value || "")].length; }
function required(manifest, field, maximum) {
  const value = manifest[field];
  if (typeof value !== "string" || !value.trim()) fail(`${manifest.locale} ${field} is required`);
  if (count(value) > maximum) fail(`${manifest.locale} ${field} is ${count(value)} characters; App Store Connect allows ${maximum}`);
}

function manifests() {
  const marketing = path.join(root, "marketing");
  const files = fs.readdirSync(marketing)
    .filter((file) => /^appstore-listing\.[A-Za-z]{2}-[A-Za-z]{2}\.json$/.test(file))
    .sort((a, b) => a.localeCompare(b));
  const values = files.map((file) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(marketing, file), "utf8"));
    const expected = file.match(/^appstore-listing\.(.+)\.json$/)?.[1];
    if (manifest.locale !== expected) fail(`${file} declares ${manifest.locale}; expected ${expected}`);
    for (const [field, maximum] of [["name", 30], ["subtitle", 30], ["promotionalText", 170], ["keywords", 100], ["description", 4000], ["releaseNotes", 4000]]) required(manifest, field, maximum);
    for (const field of ["supportUrl", "marketingUrl", "privacyPolicyUrl"]) required(manifest, field, 255);
    if (!manifest.description.includes(TERMS_OF_USE_URL)) fail(`${manifest.locale} description must include the Terms of Use (EULA) URL for Apple subscription review`);
    return manifest;
  });
  const selected = localeFilter
    ? values.filter((manifest) => manifest.locale === localeFilter)
    : values.filter((manifest) => includeEnglish || manifest.locale !== "en-US");
  if (!selected.length) fail(localeFilter ? `No manifest found for ${localeFilter}` : "No App Store listing manifests found");
  return selected;
}

function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function jwt() {
  if (!privateKey) privateKey = fs.readFileSync(p8Path, "utf8");
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iss: issuerId, aud: "appstoreconnect-v1", exp: Math.floor(Date.now() / 1000) + 18 * 60 }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${base64url(signature)}`;
}
async function asc(pathname, init = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${jwt()}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) fail(`${init.method || "GET"} ${pathname} failed with ${response.status}: ${JSON.stringify(body?.errors || body).slice(0, 1200)}`);
  return body;
}

function appInfoAttributes(manifest) {
  return { name: manifest.name, subtitle: manifest.subtitle, privacyPolicyUrl: manifest.privacyPolicyUrl };
}
function versionAttributes(manifest) {
  return {
    description: manifest.description,
    keywords: manifest.keywords,
    marketingUrl: manifest.marketingUrl,
    promotionalText: manifest.promotionalText,
    supportUrl: manifest.supportUrl,
    whatsNew: manifest.releaseNotes,
  };
}
function assertRemote(locale, kind, actual, expected) {
  for (const [field, value] of Object.entries(expected)) if (actual?.[field] !== value) fail(`${locale} remote ${kind}.${field} does not match its manifest`);
}

async function main() {
  const localized = manifests();
  for (const manifest of localized) {
    console.log(`[appstore-listing] ${manifest.locale} (${manifest.country || "localized"}): ${manifest.name}`);
    console.log(`[appstore-listing] subtitle ${count(manifest.subtitle)}/30, promo ${count(manifest.promotionalText)}/170, keywords ${count(manifest.keywords)}/100, description ${count(manifest.description)}/4000`);
  }
  if (!write && !verifyRemote) {
    console.log(`[appstore-listing] Validated ${localized.length} locale manifest(s). Re-run with --write ${versionString} to publish metadata.`);
    return;
  }
  if (!issuerId.trim()) fail("Missing APP_STORE_CONNECT_ISSUER_ID");
  if (!fs.existsSync(p8Path)) fail(`API key file not found: ${p8Path}`);

  const app = (await asc(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&limit=1`)).data?.[0];
  if (!app) fail(`No app found for bundle id ${bundleId}`);
  const version = (await asc(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${encodeURIComponent(versionString)}&limit=1`)).data?.[0];
  if (!version) fail(`iOS version ${versionString} not found`);
  // App Store Connect keeps the live READY_FOR_SALE App Info alongside the
  // editable record for the new version. Creating a new locale against the
  // live record returns ENTITY_ERROR.RELATIONSHIP.INVALID, so always target
  // the PREPARE_FOR_SUBMISSION App Info for this release.
  const appInfoRecords = (await asc(`/v1/apps/${app.id}/appInfos?limit=50`)).data || [];
  const appInfo = appInfoRecords.find((record) => record.attributes?.state === "PREPARE_FOR_SUBMISSION")
    || appInfoRecords.find((record) => record.attributes?.state === "REJECTED")
    || appInfoRecords.find((record) => record.attributes?.state === "DEVELOPER_REJECTED")
    || appInfoRecords.find((record) => record.attributes?.state === "WAITING_FOR_REVIEW");
  if (!appInfo) fail("No App Info record found");
  console.log(`[appstore-listing] version ${versionString} state=${version.attributes.appStoreState}; appInfoState=${appInfo.attributes.appStoreState}`);

  const appInfoLocs = (await asc(`/v1/appInfos/${appInfo.id}/appInfoLocalizations?limit=200`)).data || [];
  const versionLocs = (await asc(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=200`)).data || [];
  const appInfoByLocale = new Map(appInfoLocs.map((record) => [record.attributes.locale, record]));
  const versionByLocale = new Map(versionLocs.map((record) => [record.attributes.locale, record]));

  for (const manifest of localized) {
    const infoAttributes = appInfoAttributes(manifest);
    const storeAttributes = versionAttributes(manifest);
    const existingInfo = appInfoByLocale.get(manifest.locale);
    const existingVersion = versionByLocale.get(manifest.locale);
    if (verifyRemote && !write) {
      if (!existingInfo || !existingVersion) fail(`${manifest.locale} is missing remotely`);
      assertRemote(manifest.locale, "appInfo", existingInfo.attributes, infoAttributes);
      assertRemote(manifest.locale, "version", existingVersion.attributes, storeAttributes);
      console.log(`[appstore-listing] ${manifest.locale} remote metadata verified.`);
      continue;
    }

    if (existingInfo) {
      await asc(`/v1/appInfoLocalizations/${existingInfo.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "appInfoLocalizations", id: existingInfo.id, attributes: infoAttributes } }) });
    } else {
      const created = await asc("/v1/appInfoLocalizations", { method: "POST", body: JSON.stringify({ data: { type: "appInfoLocalizations", attributes: { locale: manifest.locale, ...infoAttributes }, relationships: { appInfo: { data: { type: "appInfos", id: appInfo.id } } } } }) });
      appInfoByLocale.set(manifest.locale, created.data);
    }
    if (existingVersion) {
      await asc(`/v1/appStoreVersionLocalizations/${existingVersion.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "appStoreVersionLocalizations", id: existingVersion.id, attributes: storeAttributes } }) });
    } else {
      const created = await asc("/v1/appStoreVersionLocalizations", { method: "POST", body: JSON.stringify({ data: { type: "appStoreVersionLocalizations", attributes: { locale: manifest.locale, ...storeAttributes }, relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } } } }) });
      versionByLocale.set(manifest.locale, created.data);
    }
    console.log(`[appstore-listing] ${manifest.locale} metadata published.`);
  }
}

main().catch((error) => { console.error(error.message || error); process.exit(1); });
