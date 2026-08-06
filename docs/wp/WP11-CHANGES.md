# WP11 Changes — Gamification, milestones, and normalized leaderboards

Completed: 2026-08-01

## 1. Course category normalization

- Added `CourseCategory`, `Course.category`, and `Course.categorySource` persistence and sanitization.
- Added a focused `POST /api/course/classify` step on the existing syllabus AI infrastructure. The model receives the locked enums in both its prompt and response schema, and the response is strictly validated server-side before it is accepted.
- Classification runs after course creation/import and enriches unclassified legacy courses. The code re-reads the latest course after the network call, so a manual Course Hub correction always wins and is never overwritten by AI.
- Added Course Hub subject/level controls. Incomplete or invalid pairs cannot be saved.
- Cohort keys contain only canonical subject and level. Raw school and course-code identity are not included, and unclassified courses have no cohort key.

Exact locked 18-subject taxonomy, in order:

1. Math
2. Computer Science
3. Physics
4. Chemistry
5. Biology
6. Engineering
7. Economics
8. Business
9. Psychology
10. Political Science
11. History
12. English & Literature
13. Languages
14. Art & Design
15. Music
16. Philosophy
17. Nursing & Health Sciences
18. Other

Exact level taxonomy: `Intro`, `Intermediate`, `Advanced`, `Graduate`.

## 2. XP model

- Added pure completion, Pomodoro, grant-ledger, daily-total, and week/month/semester window functions.
- Added explicit completion state/timestamps for course items and events. New records receive a real creation timestamp; legacy records with unknown creation time remain unknown and therefore cannot receive backfilled XP.
- Only an explicit owner completion transition can create a `done` item. Planner-created/edited items cannot arrive pre-completed and bypass the guarded XP path.
- Added automatic streak mercy: one freeze for one ordinary missed date per rolling seven days. Dates inside a configured school `Break` pause the streak without using a freeze. Widget streak computation uses the same break/freeze inputs.
- Completion, Pomodoro, and streak UI now report the individual event to the server. Reward pops display the amount actually granted by the server after idempotency and cap enforcement.
- Added the required `motion/react` reward behavior: spring-in/fade-out `+X XP` pops at course/calendar checkboxes, the Pomodoro timer, and the streak chip; animated normal streak increments; a visually distinct blue Snowflake `saved` state for automatic freezes and school-break saves.

Exact locked XP values and caps:

- Imported course-item base: `10 * (weightPercent / 10)`, floor `1` XP. This is algebraically the weight percentage when present: 25% = 25 base XP, 2% = 2 base XP, unweighted = 1 base XP.
- Early completion: `1.5x`.
- On-time/day-of completion: `1.0x`.
- Late completion: `0x`, never negative.
- Manual task/event completion: the same weight/timing result multiplied by `0.25`.
- Completed Pomodoro work session: `5 XP`, at most `6` sessions/day, therefore at most `30 XP/day` from Pomodoros.
- Streak-day continuation: `3 XP/day`, once per date, with no compounding.
- Hard total cap across every source: `150 XP/day`, enforced in the server transaction.

Anti-farming includes created-before-due eligibility, a durable `{uid}:{itemId}:{action}` once-only guard, exact fixed-source validation, source-specific sane single-action bounds, the Pomodoro session cap, and the server daily cap.

## 3. Milestones

- Added an owner-only derivation API over the live `Course[]` and `CourseItem[]`; there is no viewer/user lookup argument and no shadow copy of coursework.
- Added all-course and per-course `X of Y` progress, type breakdowns, all-exams-complete state, and the owner's existing item scores.
- Added persistent earned-badge reconciliation to the app store and account cloud sync. Earned threshold/streak badges are never revoked or re-earned after reopening/breaking; qualifying no-late months use distinct month-keyed records.
- Added the Course Hub milestones dashboard and a real full-screen `motion/react` badge-unlock celebration with spring entrance, glow, trophy animation, and an explicit celebration action.

Exact locked badge set:

- Per course: `course_25`, `course_50`, `course_75`, `course_100`.
- `course_100` is rendered as `Syllabus cleared`; no duplicate 100%/semester badge exists.
- Calendar-month record: `no_late_month`, keyed by `month` so separate qualifying months can each be earned once.
- First-reach streak records: `streak_7`, `streak_30`, `streak_100`.
- Records use `{ id, kind, courseId?, month?, earnedAt }`. The server rejects kinds outside this locked set before any revealed badge list is returned.

## 4. Server-authoritative leaderboard

- Added authenticated, rate-limited `POST /api/xp/event`, `GET /api/xp/leaderboard/:categoryKey?window=week|month|semester`, and `POST /api/xp/profile` endpoints. `GET /api/xp/profile` supports the owner's settings UI without returning stored academic detail.
- Firestore uses `xp_profiles`, `xp_grants`, and `xp_daily`. Grant documents are SHA-256 document IDs derived from the durable `{uid}:{itemId}:{action}` guard, and the transaction atomically enforces idempotency, the six-Pomodoro limit, and the `150 XP` daily cap. The same exported policy functions power the in-memory fallback and tests.
- Event input validation checks authenticated ownership, source/action pairing, item/session identity, finite non-future timestamps, valid category/semester values, exact Pomodoro/streak amounts, and sane maximum amounts for item completions.
- Leaderboards use normalized category membership, include XP from every source in the selected Monday-week/calendar-month/active-semester window, sort descending with deterministic ties, and return raw `totalXp`.
- Participation defaults on (`optedOutOfLeaderboard: false`) and academic reveal defaults off (`revealAcademicDetail: false`). Opted-out profiles are removed before rows are constructed. For reveal-off profiles the `detail` property is not constructed at all; filtering is not delegated to the client. Revealed detail contains average grade, GPA, highest-XP category, and full validated badge records.
- Account deletion now removes the private XP profile, grants, and daily ledgers from both Firestore and the in-memory fallback.
- Added credit-weighted `computeCourseGPA(courses, items)` in `academicPlan.ts`; it uses contract-aware course grades and excludes courses without a grade.
- Added the Course Hub leaderboard for each classified category, week/month/semester controls, raw XP/rank rows, and PersonSheet academic detail/full badge rendering only when the server supplied `detail`.
- Added profile settings for `Show my academic detail on the leaderboard` and `Leave the leaderboard`.
- Added the required own-rank animation: `motion` layout reordering while mounted and a stored prior-rank entrance offset when rank changed between visits.

### Privacy invariants are covered by a real server test

`scripts/leaderboard-self-test.ts` imports the exported policy functions from the actual `server.ts` used by the endpoints and runs them against the in-memory Firestore-equivalent state. It verifies normalized cohort membership; invalid/unclassified exclusion; complete opted-out exclusion; object-level and serialized absence of reveal-off detail, average, and badges; absence of an opted-out user's secret badge; full badge records only when explicitly revealed; locked badge-kind validation; per-item idempotency; the server `150 XP` daily cap; raw XP totals; and descending rank order. This is executable server logic, not a prose assertion or client-only pure-function test.

### Explicit server recomputation follow-up

The server does not currently persist the user's full raw course/item dataset, so it cannot independently recompute an imported item's exact weight, due date, creation date, or timing multiplier from authoritative raw course records. WP11 implements the defense-in-depth minimum required by the spec—individual events rather than bulk totals, authenticated ownership, durable once-only guards, action/source validation, exact fixed-source amounts, source-specific single-action bounds, future-timestamp rejection, Pomodoro cap, and transactional total daily cap. Full recomputation would require a larger server-side course-data model and remains a follow-up; it is not silently represented as complete here.

## New files

- `src/lib/courseCategory.ts`
- `src/lib/xp.ts`
- `src/lib/milestones.ts`
- `src/lib/leaderboard.ts`
- `scripts/course-category-self-test.ts`
- `scripts/xp-self-test.ts`
- `scripts/milestones-self-test.ts`
- `scripts/leaderboard-self-test.ts`
- `docs/wp/WP11-CHANGES.md`

## New self-tests

- `npm run course-category:test` — exact enums/prompt/response validation, manual override precedence, and unclassified cohort exclusion.
- `npm run xp:test` — locked formulas and source asymmetry, timing, anti-backfill, Pomodoro/daily caps, once-only toggle guard, window boundaries, freeze, and Break behavior.
- `npm run milestones:test` — live progress/type/course/grade derivation, exact badge tiers, monthly records, never-revoke behavior, and owner-only API shape.
- `npm run leaderboard:test` — the real `server.ts` leaderboard/grant/profile policy, privacy serialization invariants, cohort/rank behavior, idempotency, caps, locked badge validation, and contract-aware GPA.

All four are included in the main `npm test` chain and therefore in `npm run verify`.

## Required gates

To keep the required nested test chain deterministic in restricted/CI environments, test scripts use `node --import tsx` (which does not create the `tsx` CLI's IPC socket), and the repository's established `PORT=0` server-test mode now binds no listener and selects the real in-memory server fallbacks instead of attempting external Firestore access. Positive-port development/production startup is unchanged.

The requested sequence `npm run i18n:test && npx tsc --noEmit && npm run verify` is green.

- `npm run i18n:test` — **PASS**. Final pass line: `i18n self-test passed (1082 literal keys)`
- `npx tsc --noEmit` — **PASS**. Final result: `exit 0` (TypeScript emits no pass text).
- `npm run verify` — **PASS**. Final pass line: `whole-app release gate passed (seed=whole-app-release-v1, date=2026-07-13)`; final output line: `TOTAL: 18,432 scenarios, 406,606 assertions, 0 network calls`
