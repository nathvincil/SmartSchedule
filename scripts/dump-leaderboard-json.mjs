#!/usr/bin/env node
/** One-off: dump a computed leaderboard (via the real server policy fn) as JSON, for
 *  feeding into a browser-side fetch mock to visually verify the real UI. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Firestore } from "@google-cloud/firestore";
import { listXpLeaderboardInMemory, createXpServerMemoryState } from "../server.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const categoryKey = process.argv[2] || "Math|Intro";
const win = process.argv[3] || "week";

for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  try {
    const raw = await readFile(path.join(root, file), "utf8");
    Object.assign(process.env, dotenv.parse(raw));
  } catch { /* missing */ }
}

const db = new Firestore({ projectId: "ai-studio-applet-webapp-b5618", databaseId: "smartschedule" });
const profilesSnap = await db.collection("xp_profiles").where("categoryKeys", "array-contains", categoryKey).get();
const state = createXpServerMemoryState();
for (const doc of profilesSnap.docs) {
  const data = doc.data();
  state.profiles.set(doc.id, {
    uid: doc.id, displayName: data.displayName, handle: data.handle,
    optedOutOfLeaderboard: !!data.optedOutOfLeaderboard, revealAcademicDetail: !!data.revealAcademicDetail,
    categoryKeys: data.categoryKeys || [], cohortKeys: data.cohortKeys || [], gpa: data.gpa ?? null, avgGrade: data.avgGrade ?? null,
    badges: data.badges || [], updatedAt: data.updatedAt,
  });
  const grantsSnap = await db.collection("xp_grants").where("uid", "==", doc.id).get();
  for (const g of grantsSnap.docs) state.grants.set(g.data().guardKey, g.data());
}
const entries = listXpLeaderboardInMemory(state, categoryKey, win);
console.log(JSON.stringify(entries));
