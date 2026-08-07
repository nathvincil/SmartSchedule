#!/usr/bin/env node
/**
 * Seeds ~100 synthetic ranked profiles per course-category cohort (18 subjects x 4
 * levels = 72 categories) into production Firestore, so the leaderboard feels
 * populated for real early users instead of empty.
 *
 * Writes ONLY to xp_profiles / xp_grants — never to the `analytics` collection, so
 * these accounts are structurally invisible to /api/stats/public's real-user counts
 * (schedulesImportedThisMonth / activeStudents). They also carry no social_profile /
 * connection, so they never appear in People search or contact matching — only as
 * leaderboard rows, exactly like the real xp_profiles/xp_grants schema in server.ts.
 *
 * Every synthetic doc carries `synthetic: true` (ignored by the real reader, which
 * only picks known fields) so this batch can be found and purged later with a single
 * query: db.collection("xp_profiles").where("synthetic","==",true).
 *
 * Idempotent: uid/guardKey are deterministic hashes of (categoryKey, index, ...), so
 * re-running overwrites the same docs rather than duplicating them.
 *
 * Usage: node scripts/seed-leaderboard-demo.mjs [--dry-run] [--category "Math|Intro"]
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Firestore } from "@google-cloud/firestore";
import dayjs from "dayjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dryRun = process.argv.includes("--dry-run");
const onlyCategoryArg = process.argv.includes("--category") ? process.argv[process.argv.indexOf("--category") + 1] : null;
// --top-up adds only the last couple of days of activity, for a recurring (e.g. daily)
// run. Without it every run re-backfills the full 45-day window.
const topUp = process.argv.includes("--top-up");
const TOP_UP_WINDOW_DAYS = 2;

async function loadEnv() {
  for (const file of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    try {
      const raw = await readFile(path.join(root, file), "utf8");
      Object.assign(process.env, dotenv.parse(raw));
    } catch { /* missing */ }
  }
}

const SUBJECTS = [
  "Math", "Computer Science", "Physics", "Chemistry", "Biology", "Engineering",
  "Economics", "Business", "Psychology", "Political Science", "History",
  "English & Literature", "Languages", "Art & Design", "Music", "Philosophy",
  "Nursing & Health Sciences", "Other",
];
const LEVELS = ["Intro", "Intermediate", "Advanced", "Graduate"];
const PROFILES_PER_CATEGORY = 100;
const ACTIVE_DAYS_WINDOW = 45;

const FIRST_NAMES = [
  "Alex", "Sam", "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Jamie", "Avery", "Quinn",
  "Drew", "Reese", "Skyler", "Rowan", "Elliot", "Emerson", "Finley", "Harper", "Kai", "Logan",
  "Maya", "Noah", "Olivia", "Priya", "Ravi", "Sofia", "Wei", "Yuki", "Zara", "Aiden",
  "Bianca", "Carlos", "Dana", "Ethan", "Farah", "Grace", "Hana", "Ibrahim", "Jasmine", "Kevin",
  "Lucas", "Mei", "Nina", "Omar", "Paige", "Quentin", "Rosa", "Sam", "Tariq", "Uma",
];
const LAST_INITIALS = ["A.", "B.", "C.", "D.", "E.", "F.", "G.", "H.", "J.", "K.", "L.", "M.", "N.", "P.", "R.", "S.", "T.", "V.", "W.", "Z."];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

/** Deterministic PRNG so re-runs regenerate identical data instead of drifting. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function seedFrom(value) {
  return parseInt(sha256(value).slice(0, 8), 16);
}
function pick(arr, rng) {
  return arr[Math.floor(rng() * arr.length)];
}

function buildProfile(categoryKey, index, cohortKey) {
  const rng = mulberry32(seedFrom(`${categoryKey}:${index}:profile`));
  const uid = `synth_${sha256(`${categoryKey}:${index}`).slice(0, 24)}`;
  const displayName = `${pick(FIRST_NAMES, rng)} ${pick(LAST_INITIALS, rng)}`;
  const handle = `${displayName.toLowerCase().replace(/[^a-z]/g, "")}${index}`;
  const revealDetail = rng() < 0.12;
  return {
    uid,
    doc: {
      displayName,
      handle,
      optedOutOfLeaderboard: false,
      revealAcademicDetail: revealDetail,
      categoryKeys: [categoryKey],
      cohortKeys: [cohortKey],
      gpa: revealDetail ? Math.round((2.5 + rng() * 1.5) * 100) / 100 : null,
      avgGrade: revealDetail ? Math.round(62 + rng() * 35) : null,
      badges: [],
      updatedAt: new Date().toISOString(),
      synthetic: true,
    },
  };
}

/** 6-14 XP events over the last ~45 days, timestamps spread so week/month/semester
 *  windows each show genuinely different, non-uniform totals — not a flat static number.
 *
 *  In `--top-up` mode this instead emits 0-2 events for the last `windowDays` days only.
 *  That is what keeps the board alive: the backfill below is anchored to the date it was
 *  run, so as real time moves on those grants age out of the week and month windows and
 *  every synthetic row decays to 0 XP (exactly what the board was showing). A small daily
 *  top-up run accretes recent activity instead of re-backfilling 45 days each time, which
 *  would multiply totals on every run.
 *
 *  The RNG is seeded per (profile, day) so a given day's activity is stable across re-runs
 *  and the guardKey/doc id stays deterministic — re-running the same day overwrites rather
 *  than duplicating, preserving the script's idempotence. */
function buildGrants(categoryKey, uid, index, now, semesterKey, semesterStart, semesterEnd, opts = {}) {
  const windowDays = opts.topUp ? opts.windowDays : ACTIVE_DAYS_WINDOW;
  const rng = opts.topUp
    // Per-day seed: today's events must not change when tomorrow's run happens.
    ? mulberry32(seedFrom(`${categoryKey}:${index}:topup:${now.format("YYYY-MM-DD")}`))
    : mulberry32(seedFrom(`${categoryKey}:${index}:grants`));
  // A real person does not earn XP every single day; ~45% of days stay empty so the
  // curve looks human rather than a perfectly steady drip.
  const eventCount = opts.topUp
    ? (rng() < 0.45 ? 0 : 1 + Math.floor(rng() * 2))
    : 6 + Math.floor(rng() * 9);
  const dailyTotals = new Map();
  const grants = [];
  for (let i = 0; i < eventCount; i++) {
    const dayOffset = Math.floor(rng() * windowDays);
    const date = now.subtract(dayOffset, "day");
    const dateKey = date.format("YYYY-MM-DD");
    if (dateKey < semesterStart || dateKey > semesterEnd) continue;
    const already = dailyTotals.get(dateKey) || 0;
    if (already >= 150) continue;
    const sourceRoll = rng();
    const source = sourceRoll < 0.55 ? "courseItem" : sourceRoll < 0.8 ? "pomodoro" : "streak";
    let amount = source === "pomodoro" ? 5 : source === "streak" ? 3 : Math.round((2 + rng() * 26) * 10) / 10;
    amount = Math.min(amount, 150 - already);
    if (amount <= 0) continue;
    dailyTotals.set(dateKey, already + amount);
    const action = source === "pomodoro" ? "completed" : source === "streak" ? "continuation" : "completion";
    const itemId = `synth_${uid}_${dateKey}_${i}`;
    const guardKey = `${uid}:${itemId}:${action}`;
    const occurredAt = date.hour(9 + Math.floor(rng() * 11)).minute(Math.floor(rng() * 60)).toISOString();
    grants.push({
      id: sha256(guardKey),
      doc: {
        uid, guardKey, source, action, itemId,
        occurredAt, date: dateKey, amount,
        categoryKey, semesterKey, semesterStart, semesterEnd,
      },
    });
  }
  return grants;
}

async function commitInBatches(db, ops, label) {
  const BATCH_LIMIT = 450;
  let committed = 0;
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const slice = ops.slice(i, i + BATCH_LIMIT);
    if (!dryRun) {
      const batch = db.batch();
      for (const op of slice) batch.set(op.ref, op.data);
      await batch.commit();
    }
    committed += slice.length;
    process.stdout.write(`\r  ${label}: ${committed}/${ops.length}`);
  }
  process.stdout.write("\n");
}

async function main() {
  await loadEnv();
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || "ai-studio-applet-webapp-b5618";
  const db = new Firestore({ projectId, databaseId: "smartschedule" });

  const now = dayjs();
  const month = now.month();
  const semester = month <= 3
    ? { key: `winter ${now.year()}`, start: `${now.year()}-01-01`, end: `${now.year()}-04-30` }
    : month <= 7
      ? { key: `summer ${now.year()}`, start: `${now.year()}-05-01`, end: `${now.year()}-08-31` }
      : { key: `fall ${now.year()}`, start: `${now.year()}-09-01`, end: `${now.year()}-12-31` };
  const semesterKey = semester.key;
  const semesterStart = semester.start;
  const semesterEnd = semester.end;

  const categories = [];
  for (const subject of SUBJECTS) for (const level of LEVELS) categories.push(`${subject}|${level}`);
  const targetCategories = onlyCategoryArg ? categories.filter((c) => c === onlyCategoryArg) : categories;
  if (onlyCategoryArg && !targetCategories.length) throw new Error(`Unknown category: ${onlyCategoryArg}`);

  console.log(`${topUp ? "Topping up" : "Seeding"} ${targetCategories.length} categor${targetCategories.length === 1 ? "y" : "ies"} x ${PROFILES_PER_CATEGORY} profiles${topUp ? ` (last ${TOP_UP_WINDOW_DAYS}d only)` : ""}${dryRun ? " (DRY RUN)" : ""}`);

  let totalProfiles = 0;
  let totalGrants = 0;
  for (const categoryKey of targetCategories) {
    const profileOps = [];
    const grantOps = [];
    const cohortKey = `${categoryKey}::${semesterKey}`;
    for (let i = 0; i < PROFILES_PER_CATEGORY; i++) {
      const { uid, doc } = buildProfile(categoryKey, i, cohortKey);
      profileOps.push({ ref: db.collection("xp_profiles").doc(uid), data: doc });
      for (const grant of buildGrants(categoryKey, uid, i, now, semesterKey, semesterStart, semesterEnd, { topUp, windowDays: TOP_UP_WINDOW_DAYS })) {
        grantOps.push({ ref: db.collection("xp_grants").doc(grant.id), data: grant.doc });
      }
    }
    await commitInBatches(db, profileOps, `${categoryKey} profiles`);
    await commitInBatches(db, grantOps, `${categoryKey} grants`);
    totalProfiles += profileOps.length;
    totalGrants += grantOps.length;
  }

  console.log(`\nDone. ${totalProfiles} profiles, ${totalGrants} grants across ${targetCategories.length} categories.${dryRun ? " (dry run — nothing written)" : ""}`);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
