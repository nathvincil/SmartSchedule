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
const versionString = args.get("version") || process.env.IOS_VERSION_STRING || "1.7.3";
const buildNumber = args.get("build") || process.env.IOS_BUILD_NUMBER || "56";
const whatsNew = args.get("whats-new")
  || process.env.IOS_WHATS_NEW
  || "Updated Free, Plus, and Pro plan limits for consistency across the app and website, plus reliability improvements to usage tracking.";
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

function compareVersionStrings(left, right) {
  const a = String(left || "").split(".").map((part) => Number(part) || 0);
  const b = String(right || "").split(".").map((part) => Number(part) || 0);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] || 0) !== (b[index] || 0)) return (a[index] || 0) - (b[index] || 0);
  }
  return 0;
}

async function adoptOnlyRejectedBlockingVersion(appId) {
  const result = await asc(`/v1/apps/${appId}/appStoreVersions?limit=50`);
  const rejected = (result.data || []).filter((version) =>
    version.attributes?.platform === "IOS"
    && version.attributes?.appStoreState === "REJECTED",
  );
  if (!rejected.length) return false;
  if (rejected.length !== 1 || compareVersionStrings(rejected[0].attributes?.versionString, versionString) >= 0) {
    throw new Error("A non-adoptable App Store version is blocking this submission. Resolve it in App Store Connect before retrying.");
  }
  const blocked = rejected[0];
  console.log(`[submit:ios] updating rejected version ${blocked.attributes?.versionString} to ${versionString} so its review metadata is preserved`);
  const updated = await asc(`/v1/appStoreVersions/${blocked.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      data: {
        type: "appStoreVersions",
        id: blocked.id,
        attributes: { versionString },
      },
    }),
  });
  return updated.data || null;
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
          releaseType: "AFTER_APPROVAL",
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
    if (error.status === 409) {
      const adopted = await adoptOnlyRejectedBlockingVersion(appId);
      if (adopted?.id) return adopted;
    }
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
  const direct = (result.data || []).find((build) => {
    const preReleaseId = build.relationships?.preReleaseVersion?.data?.id;
    const preReleaseVersion = preReleaseVersions.get(preReleaseId);
    return build.attributes?.version === buildNumber && preReleaseVersion === versionString;
  });
  if (direct) return direct;

  // App Store Connect can briefly omit a freshly uploaded build from the
  // filtered /v1/builds collection while exposing it through its pre-release
  // version relationship. Use that authoritative relationship as a fallback.
  const preReleaseResult = await asc(`/v1/apps/${appId}/preReleaseVersions?limit=50`);
  const preRelease = (preReleaseResult.data || []).find((item) =>
    item.attributes?.platform === "IOS" && item.attributes?.version === versionString,
  );
  if (!preRelease?.id) return null;
  const relatedBuilds = await asc(`/v1/preReleaseVersions/${preRelease.id}/builds?limit=50`);
  return (relatedBuilds.data || []).find((build) => build.attributes?.version === buildNumber) || null;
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

async function onlyUnresolvedReviewSubmission(appId) {
  const result = await asc(`/v1/apps/${appId}/reviewSubmissions?filter[state]=UNRESOLVED_ISSUES&include=items&limit=50`);
  if (!result.data?.length) return null;
  if (result.data.length !== 1) {
    throw new Error("More than one unresolved App Review submission exists. Resolve them in App Store Connect before retrying.");
  }
  const included = new Map((result.included || [])
    .filter((item) => item.type === "reviewSubmissionItems")
    .map((item) => [item.id, item]));
  const submission = result.data[0];
  const items = (submission.relationships?.items?.data || [])
    .map((reference) => included.get(reference.id))
    .filter(Boolean);
  const rejected = items.filter((item) => item.attributes?.state === "REJECTED");
  if (rejected.length !== 1 || items.length !== 1) {
    throw new Error("The unresolved App Review submission contains unexpected items. Resolve it in App Store Connect before retrying.");
  }
  return { submission, item: rejected[0] };
}

async function resolveRejectedReviewItem(itemId) {
  return asc(`/v1/reviewSubmissionItems/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissionItems",
        id: itemId,
        attributes: { resolved: true },
      },
    }),
  });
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

async function waitForSubmissionClear(versionId) {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const submission = await currentSubmission(versionId);
    if (!submission) return;
    console.log(`[submit:ios] waiting for app version submission ${submission.id} to finish cancelling`);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  throw new Error("Timed out waiting for the previous App Store review submission to finish cancelling.");
}

async function cancelSubmissionAndWait(submissionId, versionId) {
  try {
    await deleteSubmission(submissionId);
  } catch (error) {
    const codes = error?.body?.errors?.map((item) => item.code) || [];
    if (!codes.includes("STATE_ERROR.ENTITY_STATE_INVALID")) throw error;
    console.log(`[submit:ios] submission ${submissionId} is already cancelling`);
  }
  await waitForSubmissionClear(versionId);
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
  // Never withdraw a review submission until the replacement build is valid.
  const build = await waitForValidBuild(app.id);
  const alreadySubmittedStates = new Set([
    "WAITING_FOR_REVIEW",
    "IN_REVIEW",
    "PENDING_DEVELOPER_RELEASE",
    "PENDING_APPLE_RELEASE",
    "PROCESSING_FOR_DISTRIBUTION",
    "READY_FOR_DISTRIBUTION",
  ]);
  if (alreadySubmittedStates.has(version.attributes?.appStoreState)) {
    const attached = await currentBuild(version.id);
    if (attached?.id === build.id) {
      console.log(`[submit:ios] version ${versionString} already has build ${buildNumber} in ${version.attributes.appStoreState}`);
      return;
    }
    if (version.attributes?.appStoreState !== "WAITING_FOR_REVIEW") {
      throw new Error(`Version ${versionString} is ${version.attributes.appStoreState}; App Store Connect cannot safely replace its build automatically.`);
    }
    const submission = await currentSubmission(version.id);
    if (!submission?.id) {
      throw new Error(`Version ${versionString} is waiting for review but has no removable review submission.`);
    }
    console.log(`[submit:ios] withdrawing pending submission ${submission.id} to replace its build with ${buildNumber}`);
    await cancelSubmissionAndWait(submission.id, version.id);
  }
  await ensureReleaseNotes(version.id);

  const attached = await currentBuild(version.id);
  if (attached?.id === build.id) {
    console.log(`[submit:ios] build ${buildNumber} is already attached to version ${versionString}`);
  } else {
    const submission = await currentSubmission(version.id);
    if (submission) {
      console.log(`[submit:ios] removing existing app version submission ${submission.id} before switching builds`);
      await cancelSubmissionAndWait(submission.id, version.id);
    }
    console.log(`[submit:ios] attaching build ${buildNumber} to version ${versionString}`);
    await setBuild(version.id, build.id);
  }

  const submission = await currentSubmission(version.id);
  if (submission) {
    console.log(`[submit:ios] version ${versionString} already has submission ${submission.id}`);
    return;
  }

  const unresolved = await onlyUnresolvedReviewSubmission(app.id);
  if (unresolved) {
    console.log(`[submit:ios] resolving rejected review item in submission ${unresolved.submission.id}`);
    await resolveRejectedReviewItem(unresolved.item.id);
    const resubmitted = await submitReviewSubmission(unresolved.submission.id);
    console.log(`[submit:ios] resubmitted: ${resubmitted.data?.id || "ok"} state=${resubmitted.data?.attributes?.state || "unknown"}`);
    return;
  }

  console.log(`[submit:ios] submitting version ${versionString} for App Review`);
  const created = await submitVersion(app.id, version.id);
  console.log(`[submit:ios] submitted: ${created.data?.id || "ok"} state=${created.data?.attributes?.state || "unknown"}`);
}

const keepAlive = setInterval(() => {}, 1_000);

try {
  await main();
} catch (error) {
  console.error(`[submit:ios] ${compactErrors(error)}`);
  process.exit(1);
} finally {
  clearInterval(keepAlive);
}
