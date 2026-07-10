#!/usr/bin/env node
/**
 * Enables sharing feature flags in Firestore share_config/global.
 * Safe to re-run — forces all sharing flags on while preserving limits.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Firestore } from "@google-cloud/firestore";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadEnv() {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    try {
      const raw = await readFile(path.join(root, file), "utf8");
      Object.assign(process.env, dotenv.parse(raw));
    } catch { /* missing */ }
  }
}

async function main() {
  await loadEnv();
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "ai-studio-applet-webapp-b5618";
  const db = new Firestore({ projectId, databaseId: "smartschedule" });
  const ref = db.collection("share_config").doc("global");
  const snap = await ref.get();
  const prev = snap.exists ? snap.data() || {} : {};
  const sharing = {
    ...(prev.sharing || {}),
    enabled: true,
    chat: true,
    groups: true,
    proposals: true,
    plannerChat: true,
    icsFeed: true,
  };
  const limits = {
    maxRecipientsPerShare: 50,
    maxEventsPerShare: 2000,
    maxActiveSharesFree: 1,
    ...(prev.limits || {}),
  };
  await ref.set({ ok: true, sharing, limits, updatedAt: new Date().toISOString() }, { merge: true });
  console.log("share_config/global updated:", JSON.stringify({ sharing, limits }, null, 2));
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
