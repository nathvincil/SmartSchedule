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
const versionString = args.get("version") || process.env.IOS_VERSION_STRING || "1.7.24";
const buildNumber = args.get("build") || process.env.IOS_BUILD_NUMBER || "85";
const withdrawOnly = args.get("withdraw") === "true";
const whatsNew = args.get("whats-new")
  || process.env.IOS_WHATS_NEW
  || "Review a few focused questions after class, then revisit them when due. Fasti also brings clearer study prompts and more reliable schedule imports and Planner updates.";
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

async function iosVersions(appId) {
  const result = await asc(`/v1/apps/${appId}/appStoreVersions?limit=50`);
  return (result.data || []).filter((version) => version.attributes?.platform === "IOS");
}

function summarizeVersionStates(versions) {
  return versions
    .map((version) => `${version.attributes?.versionString || version.id}:${version.attributes?.appStoreState || "unknown"}`)
    .join(", ");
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
  const adoptableStates = new Set(["REJECTED", "DEVELOPER_REJECTED"]);
  const rejected = (result.data || []).filter((version) =>
    version.attributes?.platform === "IOS"
    && adoptableStates.has(version.attributes?.appStoreState),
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
  const deadline = Date.now() + 5 * 60_000;
  let lastError = null;
  while (Date.now() < deadline) {
    console.log(`[submit:ios] creating iOS App Store version ${versionString}`);
    try {
      const created = await createVersion(appId);
      if (!created.data?.id) throw new Error(`Created iOS App Store version ${versionString} without an id.`);
      return created.data;
    } catch (error) {
      lastError = error;
      const retry = await findVersion(appId);
      if (retry) return retry;
      if (error.status !== 409) throw error;

      const versions = await iosVersions(appId);
      console.log(`[submit:ios] version creation is temporarily blocked; current iOS versions: ${summarizeVersionStates(versions) || "none"}`);
      const adopted = await adoptOnlyRejectedBlockingVersion(appId);
      if (adopted?.id) return adopted;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
  throw lastError || new Error(`Timed out creating iOS App Store version ${versionString}.`);
}

async function waitingVersions(appId) {
  const result = await asc(`/v1/apps/${appId}/appStoreVersions?limit=50`);
  return (result.data || []).filter((version) =>
    version.attributes?.platform === "IOS"
    && version.attributes?.appStoreState === "WAITING_FOR_REVIEW",
  );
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
  const result = await asc(`/v1/apps/${appId}/reviewSubmissions?filter[state]=UNRESOLVED_ISSUES&limit=50`);
  if (!result.data?.length) return null;
  if (result.data.length !== 1) {
    throw new Error("More than one unresolved App Review submission exists. Resolve them in App Store Connect before retrying.");
  }
  const submission = result.data[0];
  // The collection endpoint can truncate the included relationship data. Read
  // the submission's item collection directly so an old rejection containing
  // the app version plus many IAP review items is handled completely.
  const itemsResult = await asc(`/v1/reviewSubmissions/${submission.id}/items?include=appStoreVersion,inAppPurchaseVersion&limit=100`);
  const items = itemsResult.data || [];
  const rejected = items.filter((item) => item.attributes?.state === "REJECTED");
  const hasAppVersion = items.some((item) => item.relationships?.appStoreVersion?.data?.id);
  if (!items.length || rejected.length !== items.length || !hasAppVersion) {
    throw new Error("The unresolved App Review submission contains non-rejected or unexpected items. Resolve it in App Store Connect before retrying.");
  }
  return { submission, items: rejected };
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

async function withdrawSupersededWaitingVersion(appId) {
  const superseded = (await waitingVersions(appId)).filter((version) =>
    version.attributes?.versionString !== versionString,
  );
  if (!superseded.length) return;
  if (superseded.length !== 1) {
    throw new Error("More than one superseded iOS version is waiting for review. Resolve the unexpected App Store state before retrying.");
  }
  const version = superseded[0];
  const submission = await currentSubmission(version.id);
  if (!submission?.id) {
    throw new Error(`Superseded version ${version.attributes?.versionString || version.id} is waiting for review but has no removable submission.`);
  }
  console.log(`[submit:ios] withdrawing superseded version ${version.attributes?.versionString} submission ${submission.id}`);
  await cancelSubmissionAndWait(submission.id, version.id);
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

async function addInAppPurchaseVersionToReviewSubmission(submissionId, versionId) {
  return asc("/v1/reviewSubmissionItems", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
          inAppPurchaseVersion: { data: { type: "inAppPurchaseVersions", id: versionId } },
        },
      },
    }),
  });
}

async function addSubscriptionVersionToReviewSubmission(submissionId, versionId) {
  return asc("/v1/reviewSubmissionItems", {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "reviewSubmissionItems",
        relationships: {
          reviewSubmission: { data: { type: "reviewSubmissions", id: submissionId } },
          subscriptionVersion: { data: { type: "subscriptionVersions", id: versionId } },
        },
      },
    }),
  });
}

function reviewItemResourceId(reviewItemId) {
  const decoded = Buffer.from(String(reviewItemId), "base64").toString("utf8");
  const parts = decoded.split("|");
  return parts.length >= 3 ? parts.at(-1) : "";
}

async function readyReviewSubmission(appId) {
  const result = await asc(`/v1/apps/${appId}/reviewSubmissions?filter[state]=READY_FOR_REVIEW&limit=50`);
  const candidates = [];
  const emptyDrafts = [];
  for (const submission of result.data || []) {
    const items = await asc(`/v1/reviewSubmissions/${submission.id}/items?limit=100`);
    if (items.data?.length) candidates.push({ submission, items: items.data });
    else emptyDrafts.push({ submission, items: [] });
  }
  if (candidates.length > 1) {
    throw new Error("More than one non-empty READY_FOR_REVIEW submission exists. Resolve the existing App Store state before retrying.");
  }
  // Empty drafts still count toward Apple's five concurrent submissions.
  // Reuse one rather than creating another and exhausting that allowance.
  return candidates[0] || emptyDrafts[0] || null;
}

async function inAppPurchaseReviewVersions(appId) {
  const products = await asc(`/v1/apps/${appId}/inAppPurchasesV2?limit=200&fields[inAppPurchases]=productId,inAppPurchaseType,state`);
  const reviewableProductIds = (products.data || [])
    .filter((product) => ["CONSUMABLE", "NON_CONSUMABLE"].includes(product.attributes?.inAppPurchaseType))
    .map((product) => product.id);
  const versions = [];
  for (const productId of reviewableProductIds) {
    const response = await asc(`/v2/inAppPurchases/${productId}/versions?limit=50`);
    versions.push(...(response.data || []).filter((version) => version.attributes?.state === "PREPARE_FOR_SUBMISSION"));
  }
  return versions;
}

async function subscriptionReviewVersions(appId) {
  const groups = await asc(`/v1/apps/${appId}/subscriptionGroups?limit=200`);
  const versions = [];
  for (const group of groups.data || []) {
    const products = await asc(`/v1/subscriptionGroups/${group.id}/subscriptions?limit=200`);
    for (const product of products.data || []) {
      const response = await asc(`/v1/subscriptions/${product.id}/versions?limit=50`);
      versions.push(...(response.data || [])
        .filter((version) => version.attributes?.state === "PREPARE_FOR_SUBMISSION")
        .map((version) => ({ ...version, productId: product.attributes?.productId })));
    }
  }
  return versions;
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

async function submitVersion(appId, versionId, iapVersions, subscriptionVersions) {
  const existing = await readyReviewSubmission(appId);
  let submissionId = existing?.submission?.id;
  const existingItemIds = new Set((existing?.items || []).map((item) => reviewItemResourceId(item.id)));
  if (submissionId) {
    console.log(`[submit:ios] resuming existing review submission ${submissionId} with ${existing.items.length} items`);
  } else {
    const created = await createReviewSubmission(appId);
    if (!created.data?.id) throw new Error("Review submission was created without an id.");
    submissionId = created.data.id;
  }
  if (!existingItemIds.has(versionId)) await addVersionToReviewSubmission(submissionId, versionId);
  for (const iapVersion of iapVersions) {
    if (existingItemIds.has(iapVersion.id)) continue;
    await addInAppPurchaseVersionToReviewSubmission(submissionId, iapVersion.id);
  }
  for (const subscriptionVersion of subscriptionVersions) {
    if (existingItemIds.has(subscriptionVersion.id)) continue;
    await addSubscriptionVersionToReviewSubmission(submissionId, subscriptionVersion.id);
  }
  return submitReviewSubmission(submissionId);
}

async function main() {
  console.log(`[submit:ios] looking for ${bundleId} version ${versionString} build ${buildNumber}`);
  const app = await findApp();
  if (withdrawOnly) {
    const version = await findVersion(app.id);
    if (!version) throw new Error(`iOS version ${versionString} not found.`);
    const submission = await currentSubmission(version.id);
    if (!submission?.id) throw new Error(`Version ${versionString} has no removable review submission.`);
    console.log(`[submit:ios] withdrawing review submission ${submission.id} for version ${versionString}`);
    await cancelSubmissionAndWait(submission.id, version.id);
    console.log(`[submit:ios] withdrawn version ${versionString} review submission`);
    return;
  }
  // Never withdraw a review submission until the replacement build is valid.
  const build = await waitForValidBuild(app.id);
  await withdrawSupersededWaitingVersion(app.id);
  const version = await ensureVersion(app.id);
  console.log(`[submit:ios] appStoreState=${version.attributes?.appStoreState || "unknown"}`);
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
    console.log(`[submit:ios] resolving ${unresolved.items.length} rejected review items in submission ${unresolved.submission.id}`);
    for (const item of unresolved.items) {
      await resolveRejectedReviewItem(item.id);
    }
    const resubmitted = await submitReviewSubmission(unresolved.submission.id);
    console.log(`[submit:ios] resubmitted: ${resubmitted.data?.id || "ok"} state=${resubmitted.data?.attributes?.state || "unknown"}`);
    return;
  }

  console.log(`[submit:ios] submitting version ${versionString} for App Review`);
  const iapVersions = await inAppPurchaseReviewVersions(app.id);
  console.log(`[submit:ios] including ${iapVersions.length} consumable/non-consumable IAP review versions`);
  const subscriptionVersions = await subscriptionReviewVersions(app.id);
  console.log(`[submit:ios] including ${subscriptionVersions.length} subscription review versions${subscriptionVersions.length ? `: ${subscriptionVersions.map((item) => item.productId || item.id).join(", ")}` : ""}`);
  const created = await submitVersion(app.id, version.id, iapVersions, subscriptionVersions);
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
