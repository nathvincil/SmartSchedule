#!/usr/bin/env node

import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import plist from "plist";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiBase = "https://api.appstoreconnect.apple.com";
const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "0c52a787-df56-46f0-865a-0324dacf1697";
const teamId = process.env.IOS_DEVELOPMENT_TEAM || "YFRGT73H75";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
const widgetBundleId = "com.getfasti.app.widgets";
const appGroup = "group.com.getfasti.app";
export const widgetProfileName = "Fasti Widgets App Store Profile";

function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function makeToken(privateKey) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({ iss: issuerId, aud: "appstoreconnect-v1", exp: Math.floor(Date.now() / 1000) + 1200 }));
  const input = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${input}.${base64url(signature)}`;
}

function errorText(body) {
  return (body?.errors || []).map((entry) => [entry.status, entry.code, entry.title, entry.detail].filter(Boolean).join(" | ")).join("\n") || "Unknown App Store Connect error";
}

async function api(privateKey, pathname, init = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${makeToken(privateKey)}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
  const raw = await response.text();
  const body = raw ? JSON.parse(raw) : null;
  if (!response.ok) throw new Error(`${init.method || "GET"} ${pathname} failed (${response.status})\n${errorText(body)}`);
  return body;
}

async function all(privateKey, pathname) {
  const result = [];
  let next = pathname;
  while (next) {
    const page = await api(privateKey, next);
    result.push(...(page.data || []));
    next = page.links?.next ? `${new URL(page.links.next).pathname}${new URL(page.links.next).search}` : "";
  }
  return result;
}

function decodeProfile(buffer) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "fasti-appstore-profile-"));
  const profilePath = path.join(directory, "profile.mobileprovision");
  try {
    writeFileSync(profilePath, buffer);
    const result = spawnSync("security", ["cms", "-D", "-i", profilePath], { encoding: "utf8" });
    if (result.status !== 0) throw new Error("Could not decode the App Store provisioning profile.");
    return plist.parse(result.stdout);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function profileIsUsable(profile) {
  const entitlements = profile?.Entitlements || {};
  const groups = entitlements["com.apple.security.application-groups"] || [];
  return new Date(profile?.ExpirationDate || 0).getTime() > Date.now()
    && entitlements["application-identifier"] === `${teamId}.${widgetBundleId}`
    && entitlements["com.apple.developer.team-identifier"] === teamId
    && entitlements["get-task-allow"] === false
    && groups.includes(appGroup)
    && !profile?.ProvisionedDevices?.length;
}

function installProfile(buffer, profile) {
  const directory = path.join(os.homedir(), "Library", "MobileDevice", "Provisioning Profiles");
  mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, `${profile.UUID}.mobileprovision`);
  writeFileSync(destination, buffer);
  return destination;
}

async function widgetBundle(privateKey) {
  const params = new URLSearchParams({ "filter[identifier]": widgetBundleId, limit: "10" });
  const page = await api(privateKey, `/v1/bundleIds?${params}`);
  if (!page.data?.[0]) throw new Error(`${widgetBundleId} is not registered in Apple Developer.`);
  return page.data[0];
}

async function distributionCertificate(privateKey) {
  const params = new URLSearchParams({ "filter[certificateType]": "DISTRIBUTION", limit: "200" });
  const page = await api(privateKey, `/v1/certificates?${params}`);
  const identities = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" }).stdout || "";
  const certificate = (page.data || []).find((entry) => (
    new Date(entry.attributes?.expirationDate || 0).getTime() > Date.now()
    && identities.includes(entry.attributes?.displayName || "")
  ));
  if (!certificate) throw new Error("No active Apple Distribution certificate with a private key is available on this Mac.");
  return certificate;
}

export async function provisionIosAppStoreWidget() {
  if (!existsSync(p8Path)) throw new Error(`App Store Connect API key not found: ${p8Path}`);
  const privateKey = readFileSync(p8Path, "utf8");
  const [bundle, certificate, profiles] = await Promise.all([
    widgetBundle(privateKey),
    distributionCertificate(privateKey),
    all(privateKey, "/v1/profiles?limit=200"),
  ]);
  for (const profile of profiles.filter((entry) => entry.attributes?.name === widgetProfileName)) {
    const full = await api(privateKey, `/v1/profiles/${profile.id}`);
    const buffer = Buffer.from(full.data.attributes.profileContent, "base64");
    const decoded = decodeProfile(buffer);
    if (profileIsUsable(decoded)) return { profileName: decoded.Name, profilePath: installProfile(buffer, decoded) };
    await api(privateKey, `/v1/profiles/${profile.id}`, { method: "DELETE" });
  }
  console.log(`[ios:appstore] creating ${widgetProfileName}`);
  const created = await api(privateKey, "/v1/profiles", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "profiles",
        attributes: { name: widgetProfileName, profileType: "IOS_APP_STORE" },
        relationships: {
          bundleId: { data: { type: "bundleIds", id: bundle.id } },
          certificates: { data: [{ type: "certificates", id: certificate.id }] },
        },
      },
    }),
  });
  const buffer = Buffer.from(created.data.attributes.profileContent, "base64");
  const decoded = decodeProfile(buffer);
  if (!profileIsUsable(decoded)) {
    const groups = decoded?.Entitlements?.["com.apple.security.application-groups"] || [];
    throw new Error(`Apple created ${widgetProfileName}, but it does not include ${appGroup}. Included App Groups: ${groups.join(", ") || "none"}.`);
  }
  return { profileName: decoded.Name, profilePath: installProfile(buffer, decoded) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await provisionIosAppStoreWidget(), null, 2));
}
