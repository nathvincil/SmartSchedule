#!/usr/bin/env node
/**
 * Clears stale People-notification state without deleting social data.
 *
 * Default: dry run
 * Apply:   npm run people-activity:reset -- --apply
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Firestore } from "@google-cloud/firestore";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apply = process.argv.includes("--apply");

async function loadEnv() {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    try {
      Object.assign(process.env, dotenv.parse(await readFile(path.join(root, file), "utf8")));
    } catch {
      // Environment files are optional when application-default credentials are available.
    }
  }
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function nonNegativeInt(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

async function commitInBatches(db, operations) {
  const batchSize = 400;
  for (let start = 0; start < operations.length; start += batchSize) {
    const batch = db.batch();
    for (const operation of operations.slice(start, start + batchSize)) {
      batch.set(operation.ref, operation.data, { merge: true });
    }
    await batch.commit();
  }
}

async function verifyReset(db, resetAt) {
  const [inboxes, grants] = await Promise.all([
    db.collection("social_inbox").get(),
    db.collection("share_grants").where("status", "==", "active").get(),
  ]);
  const staleInboxes = inboxes.docs.filter((snap) => {
    const raw = snap.data() || {};
    return Object.keys(object(raw.unreadByChat)).length > 0
      || nonNegativeInt(raw.shareUpdates) !== 0
      || raw.activitySeenAt !== resetAt
      || raw.activityUpdatedAt !== resetAt;
  });
  const staleGrants = grants.docs.filter((snap) => {
    const raw = snap.data() || {};
    const rev = nonNegativeInt(raw.rev);
    const seenByUid = object(raw.seenRevByUid);
    const audience = Array.isArray(raw.audience?.uids) ? raw.audience.uids : [];
    return audience.some((uid) => String(uid || "") && nonNegativeInt(seenByUid[String(uid)]) < rev);
  });
  if (staleInboxes.length || staleGrants.length) {
    throw new Error(`reset verification failed: ${staleInboxes.length} inbox rows and ${staleGrants.length} active share grants still have unread state`);
  }
  return { inboxes: inboxes.size, activeGrants: grants.size };
}

async function main() {
  await loadEnv();
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "ai-studio-applet-webapp-b5618";
  const databaseId = process.env.FIRESTORE_DATABASE || "smartschedule";
  const db = new Firestore({ projectId, databaseId });
  const resetAt = new Date().toISOString();
  const [inboxes, grants] = await Promise.all([
    db.collection("social_inbox").get(),
    db.collection("share_grants").where("status", "==", "active").get(),
  ]);

  const inboxOperations = inboxes.docs.map((snap) => ({
    ref: snap.ref,
    // Preserve pending requests, offers, and proposals. They remain actionable;
    // this only clears their already-seen notification state.
    data: {
      unreadByChat: {},
      shareUpdates: 0,
      activityUpdatedAt: resetAt,
      activitySeenAt: resetAt,
      updatedAt: resetAt,
    },
  }));
  const grantOperations = grants.docs.map((snap) => {
    const raw = snap.data() || {};
    const seenRevByUid = { ...object(raw.seenRevByUid) };
    const rev = nonNegativeInt(raw.rev);
    const audience = Array.isArray(raw.audience?.uids) ? raw.audience.uids : [];
    for (const uid of audience) {
      const cleanUid = String(uid || "").trim();
      if (cleanUid) seenRevByUid[cleanUid] = rev;
    }
    return { ref: snap.ref, data: { seenRevByUid } };
  });

  const summary = {
    projectId,
    databaseId,
    inboxes: inboxOperations.length,
    activeShareGrants: grantOperations.length,
    mode: apply ? "apply" : "dry-run",
  };
  console.log(JSON.stringify(summary));
  if (!apply) {
    console.log("Dry run only. Re-run with --apply to reset current People notification state.");
    return;
  }

  await commitInBatches(db, [...inboxOperations, ...grantOperations]);
  const verified = await verifyReset(db, resetAt);
  console.log(JSON.stringify({ ok: true, resetAt, ...verified }));
}

main().catch((error) => {
  console.error(error?.stack || error?.message || error);
  process.exit(1);
});
