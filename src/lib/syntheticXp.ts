// Daily top-up generator for the seeded leaderboard cohort.
//
// The seeded profiles carry grants anchored to the day they were written, so as real time
// moves on they age out of the week/month windows and every row decays to 0 XP. This module
// generates ONE day of additional activity per profile so the board keeps moving, and is
// imported by the server's scheduled /api/internal/xp/topup route.
//
// Pure and deterministic on purpose:
//  - Same (categoryKey, index, day) always yields the same grants and the same guardKey, so
//    a retried or double-fired schedule OVERWRITES rather than double-counting XP.
//  - No Firestore, no Date.now(); the caller passes the day. That makes it unit-testable and
//    keeps the retry-safety property provable rather than assumed.
//
// Kept in src/lib because the Dockerfile copies that directory into the runtime image;
// scripts/ is not shipped, which is why the scheduled path lives here rather than shelling
// out to scripts/seed-leaderboard-demo.mjs.

import { createHash } from "node:crypto";
import { XP_DAILY_CAP, XP_POMODORO, XP_STREAK_DAY } from "./xp";

export const PROFILES_PER_CATEGORY = 100;
/** Ceiling the real /api/xp/event route enforces per user per day. Mirrored so synthetic
 *  activity can never exceed what a real account could legitimately earn. */
export const DAILY_XP_CAP = XP_DAILY_CAP;

const SYNTHETIC_FIRST_NAMES = [
  "Alex", "Sam", "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Jamie", "Avery", "Quinn",
  "Drew", "Reese", "Skyler", "Rowan", "Elliot", "Emerson", "Finley", "Harper", "Kai", "Logan",
  "Maya", "Noah", "Olivia", "Priya", "Ravi", "Sofia", "Wei", "Yuki", "Zara", "Aiden",
  "Bianca", "Carlos", "Dana", "Ethan", "Farah", "Grace", "Hana", "Ibrahim", "Jasmine", "Kevin",
  "Lucas", "Mei", "Nina", "Omar", "Paige", "Quentin", "Rosa", "Tariq", "Uma",
] as const;
const SYNTHETIC_LAST_INITIALS = ["A.", "B.", "C.", "D.", "E.", "F.", "G.", "H.", "J.", "K.", "L.", "M.", "N.", "P.", "R.", "S.", "T.", "V.", "W.", "Z."] as const;

export type SyntheticGrant = {
  id: string;
  uid: string;
  guardKey: string;
  source: "courseItem" | "pomodoro" | "streak";
  action: "completion" | "completed" | "continuation";
  itemId: string;
  occurredAt: string;
  date: string;
  amount: number;
  categoryKey: string;
  semesterKey: string;
  semesterStart: string;
  semesterEnd: string;
  synthetic: true;
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Deterministic PRNG — identical to the seeding script's, so both produce the same shape. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFrom(value: string): number {
  return parseInt(sha256(value).slice(0, 8), 16);
}

/**
 * Stable, privacy-safe display data for seeded leaderboard rows. Keeping this next to the
 * top-up generator means a fresh database cannot end up with a board full of "Fasti student"
 * fallbacks before the one-off seed script has run. It is deterministic, so retries never
 * rename a synthetic person or make the board look like a different population.
 */
export function syntheticProfileFor(categoryKey: string, index: number, cohortKey: string, updatedAt: string) {
  const rng = mulberry32(seedFrom(`${categoryKey}:${index}:profile`));
  const displayName = `${SYNTHETIC_FIRST_NAMES[Math.floor(rng() * SYNTHETIC_FIRST_NAMES.length)]} ${SYNTHETIC_LAST_INITIALS[Math.floor(rng() * SYNTHETIC_LAST_INITIALS.length)]}`;
  const handle = `${displayName.toLowerCase().replace(/[^a-z]/g, "")}${index}`;
  const revealAcademicDetail = rng() < 0.12;
  return {
    displayName,
    handle,
    optedOutOfLeaderboard: false,
    revealAcademicDetail,
    categoryKeys: [categoryKey],
    cohortKeys: [cohortKey],
    gpa: revealAcademicDetail ? Math.round((2.5 + rng() * 1.5) * 100) / 100 : null,
    avgGrade: revealAcademicDetail ? Math.round(62 + rng() * 35) : null,
    badges: [],
    updatedAt,
    synthetic: true,
  };
}

export function syntheticUidFor(categoryKey: string, index: number): string {
  return `synth_${sha256(`${categoryKey}:${index}`).slice(0, 24)}`;
}

/**
 * One day of activity for one synthetic profile.
 *
 * `dayISO` is the day being generated (YYYY-MM-DD). Roughly 45% of profiles stay idle on any
 * given day so the curve reads like people rather than a metronome.
 */
export function grantsForDay(args: {
  categoryKey: string;
  index: number;
  dayISO: string;
  semesterKey: string;
  semesterStart: string;
  semesterEnd: string;
}): SyntheticGrant[] {
  const { categoryKey, index, dayISO, semesterKey, semesterStart, semesterEnd } = args;
  const uid = syntheticUidFor(categoryKey, index);
  // Seeded by DAY: today's activity must not change when tomorrow's run happens.
  const rng = mulberry32(seedFrom(`${categoryKey}:${index}:topup:${dayISO}`));
  const idle = rng() < 0.45;
  const eventCount = idle ? 0 : 1 + Math.floor(rng() * 2);

  const grants: SyntheticGrant[] = [];
  let dayTotal = 0;
  for (let i = 0; i < eventCount; i++) {
    const roll = rng();
    const source: SyntheticGrant["source"] = roll < 0.55 ? "courseItem" : roll < 0.8 ? "pomodoro" : "streak";
    let amount = source === "pomodoro" ? XP_POMODORO : source === "streak" ? XP_STREAK_DAY : Math.round((2 + rng() * 26) * 10) / 10;
    amount = Math.min(amount, DAILY_XP_CAP - dayTotal);
    if (amount <= 0) continue;
    dayTotal += amount;
    const action: SyntheticGrant["action"] = source === "pomodoro" ? "completed" : source === "streak" ? "continuation" : "completion";
    const itemId = `synth_${uid}_${dayISO}_${i}`;
    const guardKey = `${uid}:${itemId}:${action}`;
    const hour = 9 + Math.floor(rng() * 11);
    const minute = Math.floor(rng() * 60);
    grants.push({
      id: sha256(guardKey),
      uid,
      guardKey,
      source,
      action,
      itemId,
      occurredAt: `${dayISO}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`,
      date: dayISO,
      amount,
      categoryKey,
      semesterKey,
      semesterStart,
      semesterEnd,
      synthetic: true,
    });
  }
  return grants;
}

/** Every synthetic grant for a whole category on one day. */
export function grantsForCategoryDay(args: {
  categoryKey: string;
  dayISO: string;
  semesterKey: string;
  semesterStart: string;
  semesterEnd: string;
  profiles?: number;
}): SyntheticGrant[] {
  const count = args.profiles ?? PROFILES_PER_CATEGORY;
  const out: SyntheticGrant[] = [];
  for (let index = 0; index < count; index++) {
    out.push(...grantsForDay({ ...args, index }));
  }
  return out;
}
