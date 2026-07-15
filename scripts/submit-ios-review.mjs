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

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (!arg.startsWith("--")) continue;
  const key = arg.slice(2);
  const next = process.argv[i + 1];
  if (next && !next.startsWith("--")) {
    args.set(key, next);
    i += 1;
  } else {
    args.set(key, "true");
  }
}

const keyId = process.env.APP_STORE_CONNECT_API_KEY || "L6DVJ52H7T";
const issuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || "";
const p8Path = process.env.APP_STORE_CONNECT_P8_PATH || path.join(root, ".secrets", "app-store-connect", `AuthKey_${keyId}.p8`);
const bundleId = args.get("bundle-id") || process.env.IOS_BUNDLE_ID || "com.getfasti.app";
const versionString = args.get("version") || process.env.IOS_VERSION_STRING || "1.6.3";
const buildNumber = args.get("build") || process.env.IOS_BUILD_NUMBER || "43";
const whatsNew = args.get("whats-new")
  || process.env.IOS_WHATS_NEW
  || "Improved onboarding and in-app guides, clearer group sender names, reliable shared-event proposals with participant decisions and requester finalization, richer planner previews, recurring-event controls, sync deduplication, and safety and account-deletion improvements.";
const pollMinutes = Number(args.get("poll-minutes") || 35);
const pollMs = 30_000;

if (!issuerId.trim()) throw new Error("Missing APP_STORE_CONNECT_ISSUER_ID.");
if (!fs.existsSync(p8Path)) throw new Error(`API key file not found: ${p8Path}`);

const privateKey = fs.readFileSync(p8Path, "utf8");
const apiBase = "https://api.appstoreconnect.apple.com";

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function jwt() {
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

async function asc(pathname, init = {}) {
  const response = await fetch(`${apiBase}${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${jwt()}`,
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = new Error(`${init.method || "GET"} ${pathname} failed with ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

function compactErrors(error) {
  const errors = error?.body?.errors;
  if (!Array.isArray(errors)) return error.message;
  return errors.map((e) => [e.status, e.code, e.title, e.detail].filter(Boolean).join(" | ")).join("\n");
}

async function optionalAsc(pathname, init = {}) {
  try {
    return await asc(pathname, init);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function findApp() {
  const params = new URLSearchParams({ "filter[bundleId]": bundleId, limit: "5" });
  const result = await asc(`/v1/apps?${params}`);
  if (!result.data?.length) throw new Error(`No app found for bundle id ${bundleId}`);
  return result.data[0];
}

async function findVersion(appId) {
  const params = new URLSearchParams({
    "filter[platform]": "IOS",
    "filter[versionString]": versionString,
    limit: "10",
  });
  const result = await asc(`/v1/apps/${appId}/appStoreVersions?${params}`);
  return result.data?.[0] || null;
}

async function createVersion(appId) {
  return asc("/v1/appStoreVersions", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "appStoreVersions",
        attributes: {
          platform: "IOS",
          versionString,
          releaseType: "MANUAL",
        },
        relationships: {
          app: { data: { type: "apps", id: appId } },
        },
      },
    }),
  });
}

async function ensureVersion(appId) {
  const existing = await findVersion(appId);
  if (existing) return existing;
  console.log(`[submit:ios] creating iOS App Store version ${versionString}`);
  try {
    const created = await createVersion(appId);
    if (!created.data?.id) throw new Error(`Created iOS App Store version ${versionString} without an id.`);
    return created.data;
  } catch (error) {
    const retry = await findVersion(appId);
    if (retry) return retry;
    throw error;
  }
}

async function findBuild(appId) {
  const params = new URLSearchParams({
    "filter[app]": appId,
    "filter[version]": buildNumber,
    include: "preReleaseVersion",
    sort: "-uploadedDate",
    limit: "10",
  });
  const result = await asc(`/v1/builds?${params}`);
  const preReleaseVersions = new Map((result.included || [])
    .filter((item) => item.type === "preReleaseVersions")
    .map((item) => [item.id, item.attributes?.version]));
  return (result.data || []).find((build) => {
    const preReleaseId = build.relationships?.preReleaseVersion?.data?.id;
    const preReleaseVersion = preReleaseVersions.get(preReleaseId);
    return build.attributes?.version === buildNumber && preReleaseVersion === versionString;
  }) || null;
}

async function waitForValidBuild(appId) {
  const deadline = Date.now() + pollMinutes * 60_000;
  let lastState = "not found";
  while (Date.now() < deadline) {
    const build = await findBuild(appId);
    if (build) {
      lastState = build.attributes?.processingState || "unknown";
      console.log(`[submit:ios] build ${versionString} (${buildNumber}) processingState=${lastState}`);
      if (lastState === "VALID") return build;
      if (lastState === "FAILED" || lastState === "INVALID") {
        throw new Error(`Build ${versionString} (${buildNumber}) processing failed: ${lastState}`);
      }
    } else {
      console.log(`[submit:ios] build ${versionString} (${buildNumber}) not visible yet`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`Timed out waiting for build ${versionString} (${buildNumber}) to become VALID. Last state: ${lastState}`);
}

async function currentBuild(versionId) {
  const result = await optionalAsc(`/v1/appStoreVersions/${versionId}/build`);
  return result?.data || null;
}

async function versionLocalizations(versionId) {
  const result = await asc(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`);
  return result.data || [];
}

async function updateLocalization(localizationId, attributes) {
  return asc(`/v1/appStoreVersionLocalizations/${localizationId}`, {
    method: "PATCH",
    body: JSON.stringify({
      data: {
        type: "appStoreVersionLocalizations",
        id: localizationId,
        attributes,
      },
    }),
  });
}

async function ensureReleaseNotes(versionId) {
  const localizations = await versionLocalizations(versionId);
  for (const localization of localizations) {
    if (localization.attributes?.whatsNew?.trim()) continue;
    console.log(`[submit:ios] setting What's New for ${localization.attributes?.locale || localization.id}`);
    await updateLocalization(localization.id, { whatsNew });
  }
}

async function currentSubmission(versionId) {
  const result = await optionalAsc(`/v1/appStoreVersions/${versionId}/appStoreVersionSubmission`);
  return result?.data || null;
}

async function setBuild(versionId, buildId) {
  return asc(`/v1/appStoreVersions/${versionId}/relationships/build`, {
    method: "PATCH",
    body: JSON.stringify({ data: { type: "builds", id: buildId } }),
  });
}

async function deleteSubmission(submissionId) {
  return asc(`/v1/appStoreVersionSubmissions/${submissionId}`, { method: "DELETE" });
}

async function createReviewSubmission(appId) {
  return asc("/v1/reviewSubmissions", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissions",
        attributes: { platform: "IOS" },
        relationships: {
          app: { data: { type: "apps", id: appId } },
        },
      },
    }),
  });
}

async function addVersionToReviewSubmission(submissionId, versionId) {
  return asc("/v1/reviewSubmissionItems", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
          appStoreVersion: { data: { type: "appStoreVersions", id: versionId } },
        },
      },
    }),
  });
}

async function submitReviewSubmission(submissionId) {
  return asc(`/v1/reviewSubmissions/${submissionId}`, {
    method: "PATCH",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissions",
        id: submissionId,
        attributes: { submitted: true },
      },
    }),
  });
}

async function submitVersion(appId, versionId) {
  const created = await createReviewSubmission(appId);
  const submissionId = created.data?.id;
  if (!submissionId) throw new Error("Review submission was created without an id.");
  await addVersionToReviewSubmission(submissionId, versionId);
  return submitReviewSubmission(submissionId);
}

async function main() {
  console.log(`[submit:ios] looking for ${bundleId} version ${versionString} build ${buildNumber}`);
  const app = await findApp();
  const version = await ensureVersion(app.id);
  console.log(`[submit:ios] appStoreState=${version.attributes?.appStoreState || "unknown"}`);
  await ensureReleaseNotes(version.id);

  const build = await waitForValidBuild(app.id);
  const attached = await currentBuild(version.id);
  if (attached?.id === build.id) {
    console.log(`[submit:ios] build ${buildNumber} is already attached to version ${versionString}`);
  } else {
    const submission = await currentSubmission(version.id);
    if (submission) {
      console.log(`[submit:ios] removing existing app version submission ${submission.id} before switching builds`);
      await deleteSubmission(submission.id);
    }
    console.log(`[submit:ios] attaching build ${buildNumber} to version ${versionString}`);
    await setBuild(version.id, build.id);
  }

  const submission = await currentSubmission(version.id);
  if (submission) {
    console.log(`[submit:ios] version ${versionString} already has submission ${submission.id}`);
    return;
  }

  console.log(`[submit:ios] submitting version ${versionString} for App Review`);
  const created = await submitVersion(app.id, version.id);
  console.log(`[submit:ios] submitted: ${created.data?.id || "ok"} state=${created.data?.attributes?.state || "unknown"}`);
}

main().catch((error) => {
  console.error(`[submit:ios] ${compactErrors(error)}`);
  process.exit(1);
});
