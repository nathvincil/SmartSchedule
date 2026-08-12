#!/usr/bin/env node
/**
 * Turns the schedule in 2026-08-back-to-school-calendar.md into real per-post folders:
 * one folder per publish date, each holding the reel, its caption, and its tags — ready
 * to hand to a scheduler or post manually without cross-referencing the calendar doc.
 *
 * Uses hardlinks (not copies) for the video: out/ already holds ~350MB of rendered
 * reels, and every post here reuses one of those exact files, so a copy would silently
 * double disk usage for zero benefit. A hardlink is a second real filename for the same
 * bytes — safe to move/zip/delete independently, no symlink-breaks-when-moved risk.
 *
 * Re-run any time reel-scripts.json changes; it always overwrites caption.txt/tags.txt
 * from this file's data (the source of truth) but never touches a folder whose concept
 * is still "pending" (days 27/28/30 below), since there's nothing to link yet.
 *
 * ── Where the tags and times actually come from (not guessed) ──────────────────────
 *
 * TAG TIERS — checked against real post counts (web search, Aug 2026), not invented:
 *   Tier A (reach, 1M+ posts):    backtoschool 6.4M · studytok 4.3M · studytips 1.2M
 *   Tier B (mid, 100K-1M posts):  collegehacks 218K
 *   Tier C (niche, 10K-100K):     collegetips 89.1K · collegetok 48.3K · universitytips 11.4K
 *   Tier D (TikTok Creative Center's own current education-category tags — count not
 *           independently confirmed, but they are the platform's own listed education
 *           tags, so they carry real algorithmic surface, not just guessed relevance):
 *           LearnOnTikTok · studywithme · productivity · tiktokuniversity · careeradvice ·
 *           SchoolVibes · FirstDayOfSchool
 *
 *   The previous list included #collegetok alongside #backtoschool as if they were
 *   comparable reach — they are not (48.3K vs 6.4M, a ~130x gap). It also used several
 *   tags with NO confirmed presence as real, active TikTok community hashtags at all
 *   (studyapp, plannerapp, productivityapp, studentapp, organizedstudent, timemanagement,
 *   freshmanyear, universitylife, studentlife lowercase) — these read like invented
 *   SaaS-marketing tags, not tags real TikTok search/discovery actually serves against.
 *   Every tag below is one of the two things above: a hashtag with a confirmed post
 *   count, or one of TikTok's own currently-listed education-category tags.
 *
 *   Each post gets exactly one Tier A (reach) + one Tier B/C (niche community, rotated)
 *   + two Tier D (platform-endorsed, rotated) — standard broad+niche mix, not a flat
 *   grab-bag, and rotated so no two posts in the same ~9-day window repeat the same set.
 *
 * TIMES — from published TikTok posting-time research (peak Mon-Thu 5-9pm; a
 * student/education-specific peak of Wed/Thu 11am-6pm; a lunch peak 1-2pm; and the
 * "post 30-60 min before the peak opens, not into it" principle):
 *   Wed/Thu  -> 11:30 (early in the Wed/Thu 11am-6pm student-specific window)
 *   Mon/Tue/Fri -> 16:00 (30-60min lead into the 5-9pm general evening peak)
 *   Sat      -> 11:00 (lead into midday weekend browsing)
 *   Sun      -> 17:00 (lead into the evening peak)
 *   The previous times (6:45pm, 7:15pm, 12:15pm, ...) were hand-picked for visual
 *   variety with no grounding — replaced with a fixed rule keyed to actual weekday,
 *   computed from each real calendar date below, not assigned by day-of-month.
 *
 * CAPTIONS were left mostly as-is: this pipeline's own README states the rule
 * ("state the outcome, not the mechanism") for a documented reason — keyword-stuffing
 * captions with search terms reads as ad copy and hurts watch-through on this platform,
 * which is the opposite of what "grounded in growth" should mean here. The three
 * captions that were genuinely vague (days 1, 3, 4) were tightened toward the
 * *validated converting search language* already proven in performance/'s own Apple
 * Search Ads data (`class schedule`, `college planner`) — real audience-demand
 * evidence for this specific product, not a generic virality guess.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(DIR, "out");
const CAL = path.join(DIR, "calendar");

const TIER_A = ["backtoschool", "studytok", "studytips"];
const TIER_BC = ["collegehacks", "collegetips", "collegetok", "universitytips"];
const TIER_D = ["LearnOnTikTok", "studywithme", "productivity", "tiktokuniversity", "careeradvice", "SchoolVibes", "FirstDayOfSchool"];

function tagsForDay(index) {
  const a = TIER_A[index % TIER_A.length];
  const bc = TIER_BC[index % TIER_BC.length];
  const d1 = TIER_D[index % TIER_D.length];
  const d2 = TIER_D[(index + 3) % TIER_D.length]; // offset so d1/d2 never collide within one post
  return [a, bc, d1, d2];
}

function timeForDate(iso) {
  const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0=Sun..6=Sat, noon UTC avoids DST/date-line edge cases
  if (weekday === 3 || weekday === 4) return "11:30"; // Wed/Thu — student-specific peak window
  if (weekday === 6) return "11:00"; // Sat
  if (weekday === 0) return "17:00"; // Sun
  return "16:00"; // Mon/Tue/Fri
}

// day, date, concept ("pending" = no reel chosen yet — see calendar doc days 27/28/30), caption
const ROWS = [
  [1, "2026-08-12", "syllabus-to-calendar", "your class schedule, from one screenshot"],
  [2, "2026-08-13", "multi-semester", "this is why I stopped deleting old semesters"],
  [3, "2026-08-14", "shift-money", "the shift-planner part nobody else has"],
  [4, "2026-08-15", "college-planner-b", "my college planner replaced four apps this week"],
  [5, "2026-08-16", "classmate-sharing", "how my group chat actually plans now"],
  [6, "2026-08-17", "assignment-tracker", "due dates that actually make sense"],
  [7, "2026-08-18", "study-planner-c", "it found study time I didn't know I had"],
  [8, "2026-08-19", "semester-reset", "move-in week, but my whole term is already set"],
  [9, "2026-08-20", "multi-semester-b", "switching terms is one tap now"],
  [10, "2026-08-21", "syllabus-to-calendar-b", "the entire week from one photo"],
  [11, "2026-08-22", "shift-money-b", "stop guessing what this paycheck is"],
  [12, "2026-08-23", "college-planner-c", "explaining why I don't need 4 apps anymore"],
  [13, "2026-08-24", "classmate-sharing-b", "group project planning, no back-and-forth texts"],
  [14, "2026-08-25", "assignment-tracker-b", "due dates finally making sense"],
  [15, "2026-08-26", "study-planner", "I actually have a study plan for once"],
  [16, "2026-08-27", "multi-semester-c", "every semester I've ever had, still here"],
  [17, "2026-08-28", "semester-reset-b", "five minutes and the whole term's handled"],
  [18, "2026-08-29", "syllabus-to-calendar-c", "nobody: / me screenshotting my timetable"],
  [19, "2026-08-30", "shift-money-c", "watching my paycheck calculate itself"],
  [20, "2026-08-31", "college-planner", "I finally deleted the other 3 planner apps"],
  [21, "2026-09-01", "classmate-sharing-c", "coordinating with my classmate in two taps"],
  [22, "2026-09-02", "assignment-tracker-c", "finding out I actually have time for this"],
  [23, "2026-09-03", "study-planner-b", "I stopped guessing when to study"],
  [24, "2026-09-04", "semester-reset-c", "already planned my whole semester"],
  [25, "2026-09-05", "multi-semester", "old semesters don't just vanish here"],
  [26, "2026-09-06", "syllabus-to-calendar", "this is still the fastest way to build a week"],
  [27, "2026-09-07", "pending", "pending"],
  [28, "2026-09-08", "pending", "pending"],
  [29, "2026-09-09", "multi-semester-b", "one tap between semesters, still true"],
  [30, "2026-09-10", "pending", "pending"],
];

const SCHEDULE = ROWS.map(([day, date, concept, caption], i) => [
  day, date, concept,
  concept === "pending" ? "pending" : timeForDate(date),
  caption,
  concept === "pending" ? ["pending"] : tagsForDay(i),
]);

fs.mkdirSync(CAL, { recursive: true });

let linked = 0, pending = 0;
const index = ["# Back-to-school calendar — folder index", "", "| Day | Date | Time | Concept | Tags | Folder |", "| --- | --- | --- | --- | --- | --- |"];

for (const [day, date, concept, time, caption, tags] of SCHEDULE) {
  const dayNum = String(day).padStart(2, "0");
  const folderName = `day-${dayNum}-${date}-${concept}`;
  const folder = path.join(CAL, folderName);
  fs.mkdirSync(folder, { recursive: true });

  if (concept === "pending") {
    fs.writeFileSync(path.join(folder, "NOTES.md"),
      `# Day ${day} — ${date} — intentionally unassigned\n\n`
      + `Per the calendar's own rule: pick whichever concept is winning by early September\n`
      + `rather than pre-committing a 5th repeat now. Fill this folder the same way as the\n`
      + `others (reel hardlink, caption.txt, tags.txt) once a concept is chosen, or re-run\n`
      + `build-calendar-folders.mjs after adding a real row to its ROWS array.\n`);
    pending++;
    index.push(`| ${day} | ${date} | — | _pending_ | — | \`${folderName}/\` |`);
    continue;
  }

  const src = path.join(OUT, `${concept}-reel.mp4`);
  const dest = path.join(folder, "reel.mp4");
  if (!fs.existsSync(src)) {
    console.error(`MISSING RENDER for day ${day}: ${src} does not exist — run render-reel.mjs --id ${concept} first`);
    process.exitCode = 1;
    continue;
  }
  fs.rmSync(dest, { force: true }); // re-linking requires the old link gone first
  fs.linkSync(src, dest);
  linked++;

  const tagLine = tags.map((t) => `#${t}`).join(" ");
  fs.writeFileSync(path.join(folder, "caption.txt"), caption + "\n");
  fs.writeFileSync(path.join(folder, "tags.txt"), tagLine + "\n");
  fs.writeFileSync(path.join(folder, "meta.json"), JSON.stringify({
    day, publishDate: date, publishTime: time, concept,
    sourceReel: `out/${concept}-reel.mp4`,
  }, null, 2) + "\n");

  index.push(`| ${day} | ${date} | ${time} | \`${concept}\` | ${tagLine} | \`${folderName}/\` |`);
}

fs.writeFileSync(path.join(CAL, "INDEX.md"), index.join("\n") + "\n");
console.log(`Built ${linked} post folders (hardlinked, 0 extra disk) + ${pending} pending placeholders in ${path.relative(DIR, CAL)}/`);
