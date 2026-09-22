// Scheduled synthetic XP top-up.
//
// The property that matters: a scheduler WILL sometimes double-fire or retry. If a retry
// produced new grant ids, the cohort's XP would inflate every time — so the generator must
// be deterministic on (category, index, day) and its document id must be derived from the
// guardKey, making a repeat run an overwrite rather than an addition.

import assert from "node:assert/strict";
import { COURSE_LEVELS, COURSE_SUBJECTS } from "../src/lib/courseCategory";
import { DAILY_XP_CAP, grantsForCategoryDay, grantsForDay, PROFILES_PER_CATEGORY, syntheticProfileFor, syntheticUidFor } from "../src/lib/syntheticXp";

const base = { categoryKey: "Computer Science|Intermediate", semesterKey: "summer 2026", semesterStart: "2026-05-01", semesterEnd: "2026-08-31" };

// Every supported subject/level gets a complete, named cohort. This guards the user-facing
// promise that a leaderboard never feels empty just because a category is less common.
assert.equal(COURSE_SUBJECTS.length * COURSE_LEVELS.length, 72);
for (const subject of COURSE_SUBJECTS) for (const level of COURSE_LEVELS) {
  const categoryKey = `${subject}|${level}`;
  const profile = syntheticProfileFor(categoryKey, 0, `${categoryKey}::fall 2026`, "2026-09-14T00:00:00.000Z");
  assert.equal(profile.categoryKeys[0], categoryKey);
  assert.ok(profile.displayName && profile.handle);
}
assert.equal(PROFILES_PER_CATEGORY, 100);

// ── Determinism / retry-safety.
const first = grantsForDay({ ...base, index: 3, dayISO: "2026-08-06" });
const second = grantsForDay({ ...base, index: 3, dayISO: "2026-08-06" });
assert.deepEqual(second, first, "the same (category, index, day) regenerates byte-identical grants");
assert.deepEqual(
  new Set(first.map((g) => g.id)).size === first.length ? "unique" : "collision",
  "unique",
  "grant ids within a day do not collide",
);

// A re-run writes to the SAME document ids, so Firestore set() overwrites and XP cannot
// inflate. This is the whole reason a double-fired schedule is safe.
const idsRun1 = grantsForCategoryDay({ ...base, dayISO: "2026-08-06", profiles: 25 }).map((g) => g.id).sort();
const idsRun2 = grantsForCategoryDay({ ...base, dayISO: "2026-08-06", profiles: 25 }).map((g) => g.id).sort();
assert.deepEqual(idsRun2, idsRun1, "a retried run targets exactly the same document ids — an overwrite, never an insert");

// ── A different day must produce genuinely different activity, or the board never moves.
const nextDay = grantsForDay({ ...base, index: 3, dayISO: "2026-08-07" });
assert.notDeepEqual(
  nextDay.map((g) => g.id),
  first.map((g) => g.id),
  "a new day yields new grants so the leaderboard actually advances",
);

// ── Identity stability: the uid must match the seeding script's scheme, or the top-up would
// attach grants to profiles that do not exist.
assert.equal(syntheticUidFor(base.categoryKey, 3), syntheticUidFor(base.categoryKey, 3), "uid derivation is stable");
assert.notEqual(syntheticUidFor(base.categoryKey, 3), syntheticUidFor(base.categoryKey, 4), "each profile index is distinct");
assert.ok(first.every((g) => g.uid === syntheticUidFor(base.categoryKey, 3)), "grants attach to their own profile's uid");

// ── Volume and caps must look like a person, not a bot.
const cohort = grantsForCategoryDay({ ...base, dayISO: "2026-08-06", profiles: 100 });
const active = new Set(cohort.map((g) => g.uid)).size;
assert.ok(active > 25 && active < 90, `roughly half the cohort is active on a given day (got ${active}/100)`);
assert.ok(cohort.length > 0, "a day produces some activity");
assert.ok(active < 100, "the minimum daily XP is represented by idle synthetic accounts");

const sevenDayTotals = Array.from({ length: 7 }, (_, offset) => {
  const day = `2026-08-${String(6 + offset).padStart(2, "0")}`;
  return Array.from({ length: 100 }, (_, index) => grantsForDay({ ...base, index, dayISO: day })
    .reduce((sum, grant) => sum + grant.amount, 0));
}).flat();
assert.ok(sevenDayTotals.some((total) => total === 0), "idle days produce the real minimum of 0 XP");
assert.ok(sevenDayTotals.some((total) => total > 0), "active days produce positive XP");
assert.ok(new Set(sevenDayTotals).size > 1, "synthetic activity changes naturally across days");
assert.ok(Math.max(...sevenDayTotals) <= DAILY_XP_CAP, "synthetic activity never exceeds the server daily ceiling");

for (let index = 0; index < 100; index++) {
  const day = grantsForDay({ ...base, index, dayISO: "2026-08-06" });
  const total = day.reduce((sum, g) => sum + g.amount, 0);
  assert.ok(total >= 0 && total <= DAILY_XP_CAP, `profile ${index} stays within the real 0-${DAILY_XP_CAP} daily XP range`);
  assert.ok(day.length <= 2, "a synthetic profile never posts an implausible burst of events in one day");
  for (const grant of day) {
    assert.ok(grant.amount > 0, "no zero/negative XP grants");
    assert.equal(grant.date, "2026-08-06", "grant date matches the generated day");
    assert.equal(grant.semesterKey, base.semesterKey, "every grant carries the same academic cohort identity");
    assert.ok(grant.occurredAt.startsWith("2026-08-06T"), "occurredAt agrees with the grant date");
    assert.equal(grant.synthetic, true, "every generated grant is tagged synthetic so it stays purgeable");
  }
}

console.log("synthetic xp self-test passed");
