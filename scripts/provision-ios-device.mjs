#!/usr/bin/env node

import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import plist from "plist";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiBase = "https://api.appstoreconnect.apple.com";
const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "0c52a787-df56-46f0-865a-0324dacf1697";
const teamId = process.env.IOS_DEVELOPMENT_TEAM || "YFRGT73H75";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH
  || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
const appBundleId = "com.getfasti.app";
const widgetBundleId = `${appBundleId}.widgets`;
const appGroup = `group.${appBundleId}`;

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createToken(privateKey) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: issuerId,
    aud: "appstoreconnect-v1",
    exp: Math.floor(Date.now() / 1000) + 20 * 60,
  }));
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return `${signingInput}.${base64url(signature)}`;
}

function compactErrors(body) {
  if (!Array.isArray(body?.errors)) return "Unknown App Store Connect error";
  return body.errors
    .map((error) => [error.status, error.code, error.title, error.detail].filter(Boolean).join(" | "))
    .join("\n");
}

async function api(privateKey, pathname, init = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${createToken(privateKey)}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`${init.method || "GET"} ${pathname} failed (${response.status})\n${compactErrors(body)}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

async function all(privateKey, pathname) {
  const records = [];
  let next = pathname;
  while (next) {
    const page = await api(privateKey, next);
    records.push(...(page?.data || []));
    const nextUrl = page?.links?.next;
    next = nextUrl ? new URL(nextUrl).pathname + new URL(nextUrl).search : "";
  }
  return records;
}

async function ensureBundleId(privateKey, identifier, name) {
  const params = new URLSearchParams({ "filter[identifier]": identifier, limit: "10" });
  const existing = await api(privateKey, `/v1/bundleIds?${params}`);
  if (existing.data?.[0]) return existing.data[0];

  console.log(`[ios:device] registering ${identifier}`);
  const created = await api(privateKey, "/v1/bundleIds", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "bundleIds",
        attributes: { identifier, name, platform: "UNIVERSAL" },
      },
    }),
  });
  return created.data;
}

async function ensureCapability(privateKey, bundleId, capabilityType) {
  const capabilities = await api(privateKey, `/v1/bundleIds/${bundleId.id}/bundleIdCapabilities`);
  if ((capabilities.data || []).some((entry) => entry.attributes?.capabilityType === capabilityType)) return;

  console.log(`[ios:device] enabling ${capabilityType} for ${bundleId.attributes.identifier}`);
  await api(privateKey, "/v1/bundleIdCapabilities", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "bundleIdCapabilities",
        attributes: { capabilityType },
        relationships: { bundleId: { data: { type: "bundleIds", id: bundleId.id } } },
      },
    }),
  });
}

async function ensureDevice(privateKey, device) {
  const params = new URLSearchParams({ "filter[udid]": device.udid, limit: "10" });
  const existing = await api(privateKey, `/v1/devices?${params}`);
  const enabled = (existing.data || []).find((entry) => entry.attributes?.status === "ENABLED");
  if (enabled) return enabled;
  if (existing.data?.length) {
    throw new Error(`The Apple Developer device record for ${device.udid} is disabled.`);
  }

  console.log(`[ios:device] registering ${device.name} with Apple Developer`);
  const created = await api(privateKey, "/v1/devices", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "devices",
        attributes: { name: device.name, platform: "IOS", udid: device.udid },
      },
    }),
  });
  return created.data;
}

async function distributionCertificate(privateKey) {
  const params = new URLSearchParams({ "filter[certificateType]": "DISTRIBUTION", limit: "200" });
  const certificates = await api(privateKey, `/v1/certificates?${params}`);
  const now = Date.now();
  const usable = (certificates.data || [])
    .filter((entry) => new Date(entry.attributes?.expirationDate || 0).getTime() > now)
    .sort((left, right) => (
      new Date(right.attributes.expirationDate).getTime() - new Date(left.attributes.expirationDate).getTime()
    ));
  if (!usable.length) throw new Error("No active Apple Distribution certificate is available for device signing.");

  const identities = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  const matching = usable.find((entry) => identities.stdout?.includes(entry.attributes?.displayName || ""));
  if (!matching) {
    throw new Error("The active Apple Distribution certificate does not have a private key in this Mac's keychain.");
  }
  return matching;
}

function decodeProfile(buffer) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "fasti-profile-"));
  const profilePath = path.join(tempDir, "profile.mobileprovision");
  try {
    writeFileSync(profilePath, buffer);
    const decoded = spawnSync("security", ["cms", "-D", "-i", profilePath], { encoding: "utf8" });
    if (decoded.status !== 0) throw new Error("Could not decode the generated provisioning profile.");
    return plist.parse(decoded.stdout);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function profileIsUsable(profile, { bundleIdentifier, deviceUdid }) {
  const groups = profile?.Entitlements?.["com.apple.security.application-groups"] || [];
  return profile?.ExpirationDate
    && new Date(profile.ExpirationDate).getTime() > Date.now()
    && profile?.Entitlements?.["application-identifier"] === `${teamId}.${bundleIdentifier}`
    && profile?.Entitlements?.["com.apple.developer.team-identifier"] === teamId
    && profile?.Entitlements?.["get-task-allow"] === false
    && profile?.ProvisionedDevices?.includes(deviceUdid)
    && groups.includes(appGroup);
}

async function profileContent(privateKey, profileId) {
  const result = await api(privateKey, `/v1/profiles/${profileId}`);
  return result.data;
}

async function ensureProfile(privateKey, { name, bundle, certificate, device }) {
  const profiles = await all(privateKey, "/v1/profiles?limit=200");
  const matches = profiles.filter((entry) => entry.attributes?.name === name);

  for (const match of matches) {
    const full = await profileContent(privateKey, match.id);
    const buffer = Buffer.from(full.attributes.profileContent, "base64");
    const decoded = decodeProfile(buffer);
    if (profileIsUsable(decoded, {
      bundleIdentifier: bundle.attributes.identifier,
      deviceUdid: device.attributes.udid,
    })) {
      return { data: full, buffer, decoded };
    }
    await api(privateKey, `/v1/profiles/${match.id}`, { method: "DELETE" });
  }

  console.log(`[ios:device] creating provisioning profile ${name}`);
  const created = await api(privateKey, "/v1/profiles", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "profiles",
        attributes: { name, profileType: "IOS_APP_ADHOC" },
        relationships: {
          bundleId: { data: { type: "bundleIds", id: bundle.id } },
          certificates: { data: [{ type: "certificates", id: certificate.id }] },
          devices: { data: [{ type: "devices", id: device.id }] },
        },
      },
    }),
  });
  const buffer = Buffer.from(created.data.attributes.profileContent, "base64");
  const decoded = decodeProfile(buffer);
  if (!profileIsUsable(decoded, {
    bundleIdentifier: bundle.attributes.identifier,
    deviceUdid: device.attributes.udid,
  })) {
    const groups = decoded?.Entitlements?.["com.apple.security.application-groups"] || [];
    throw new Error(
      `${name} was created, but Apple did not include ${appGroup}. Included App Groups: ${groups.join(", ") || "none"}.`,
    );
  }
  return { data: created.data, buffer, decoded };
}

function installProfile(profile) {
  const directory = path.join(os.homedir(), "Library", "MobileDevice", "Provisioning Profiles");
  mkdirSync(directory, { recursive: true });
  const destination = path.join(directory, `${profile.decoded.UUID}.mobileprovision`);
  writeFileSync(destination, profile.buffer);
  return destination;
}

export async function provisionIosDevice({ name, udid }) {
  if (!existsSync(p8Path)) {
    throw new Error(`App Store Connect API key not found: ${p8Path}`);
  }
  const privateKey = readFileSync(p8Path, "utf8");
  const [appBundle, widgetBundle, device, certificate] = await Promise.all([
    ensureBundleId(privateKey, appBundleId, "Fasti"),
    ensureBundleId(privateKey, widgetBundleId, "Fasti Widgets"),
    ensureDevice(privateKey, { name, udid }),
    distributionCertificate(privateKey),
  ]);

  await Promise.all([
    ensureCapability(privateKey, appBundle, "APP_GROUPS"),
    ensureCapability(privateKey, widgetBundle, "APP_GROUPS"),
  ]);

  const suffix = udid.replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
  const [appProfile, widgetProfile] = await Promise.all([
    ensureProfile(privateKey, {
      name: `Fasti Device App ${suffix}`,
      bundle: appBundle,
      certificate,
      device,
    }),
    ensureProfile(privateKey, {
      name: `Fasti Device Widgets ${suffix}`,
      bundle: widgetBundle,
      certificate,
      device,
    }),
  ]);

  installProfile(appProfile);
  installProfile(widgetProfile);
  return {
    appProfile: appProfile.decoded.Name,
    widgetProfile: widgetProfile.decoded.Name,
    // Xcode expects the keychain certificate class here. The App Store
    // Connect display name is the certificate owner's name and is not a
    // valid CODE_SIGN_IDENTITY value.
    signingIdentity: "Apple Distribution",
    teamId,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const udid = process.argv[2] || process.env.FASTI_IOS_DEVICE_UDID;
  const name = process.argv[3] || process.env.FASTI_IOS_DEVICE_NAME || "Fasti iPhone";
  if (!udid) throw new Error("Usage: node scripts/provision-ios-device.mjs <device-udid> [device-name]");
  const result = await provisionIosDevice({ name, udid });
  console.log(JSON.stringify(result, null, 2));
}
