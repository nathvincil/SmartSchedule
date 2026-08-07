#!/usr/bin/env node
/** Reads back seeded xp_profiles/xp_grants for a category and runs the EXACT
 *  production leaderboard policy function against them, to prove the seed data
 *  produces a correct, believably-varied leaderboard before trusting it live. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Firestore } from "@google-cloud/firestore";
import { listXpLeaderboardInMemory, createXpServerMemoryState } from "../server.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const categoryKey = process.argv[2] || "Math|Intro";
const window = process.argv[3] || "week";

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
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || "ai-studio-applet-webapp-b5618";
  const db = new Firestore({ projectId, databaseId: "smartschedule" });

  const profilesSnap = await db.collection("xp_profiles").where("categoryKeys", "array-contains", categoryKey).get();
  console.log(`Found ${profilesSnap.size} profiles for ${categoryKey}`);

  const state = createXpServerMemoryState();
  for (const doc of profilesSnap.docs) {
    const data = doc.data();
    state.profiles.set(doc.id, {
      uid: doc.id,
      displayName: data.displayName,
      handle: data.handle,
      optedOutOfLeaderboard: !!data.optedOutOfLeaderboard,
      revealAcademicDetail: !!data.revealAcademicDetail,
      categoryKeys: data.categoryKeys || [],
      cohortKeys: data.cohortKeys || [],
      gpa: data.gpa ?? null,
      avgGrade: data.avgGrade ?? null,
      badges: data.badges || [],
      updatedAt: data.updatedAt,
    });
    const grantsSnap = await db.collection("xp_grants").where("uid", "==", doc.id).get();
    for (const g of grantsSnap.docs) {
      const gd = g.data();
      state.grants.set(gd.guardKey, gd);
    }
  }
  console.log(`Loaded ${state.grants.size} grants total`);

  for (const w of ["week", "month", "semester"]) {
    const entries = listXpLeaderboardInMemory(state, categoryKey, w);
    const withXp = entries.filter((e) => e.totalXp > 0);
    const top5 = entries.slice(0, 5).map((e) => `${e.displayName} (@${e.handle}): ${e.totalXp} XP${e.detail ? ` [detail: gpa=${e.detail.gpa}]` : ""}`);
    console.log(`\n[${w}] ${entries.length} ranked, ${withXp.length} with XP>0, sorted-desc-ok=${entries.every((e, i) => i === 0 || entries[i - 1].totalXp >= e.totalXp)}`);
    console.log(top5.join("\n"));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
