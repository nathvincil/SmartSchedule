# WP19 — Changes

## All-time XP

- Added `"allTime"` to `XpWindow` on both client and server.
- The all-time window includes every XP grant without a date bound and uses the same grant-ledger summation helper as the existing leaderboard windows. No lifetime counter or stored level field was added.
- Added authenticated `GET /api/xp/me?window=allTime`. It sums every grant owned by the signed-in user across all course categories and returns the authoritative `totalXp`.
- The category leaderboard endpoint also accepts the new all-time window, while the visible ranking tabs remain Week, Month, and Semester as specified.

## Level curve

`levelForXp(totalXp)` derives level progress entirely from the authoritative total. Level `L` starts at `100 × (L - 1) × L` total XP, so advancing from level `L` requires `200 × L` XP. Therefore level 1 covers 0–199 XP, level 2 covers 200–599 XP, and level 3 covers 600–1,199 XP.

## Persistent display surfaces

- Course Hub renders the shared `XpLevelSummary` in the leaderboard header above the Week/Month/Semester tabs, including when no course has been categorized yet.
- Social Profile Settings renders the same `XpLevelSummary` immediately before Leaderboard privacy.
- Both surfaces fetch through `fetchXpSummary()` and `GET /api/xp/me?window=allTime`, then derive their level and progress bar with `levelForXp`; neither surface computes totals from client events.
- Successful `reportXpEvent` calls dispatch the shared XP-total refresh event. The existing `+N XP` toast remains unchanged, while any mounted persistent summary immediately refetches the durable total.
- Added English, Spanish, French, German, and Portuguese translations for all-time, level, next-level, and progress copy.

## Self-tests

- `scripts/xp-self-test.ts` now covers level boundaries at 0, 199, 200, 600, and the exact level-1000 threshold; all-time client summation with an invalid anchor; and the shared component/data-path contract for Course Hub and Settings.
- `scripts/leaderboard-self-test.ts` now proves the server all-time window includes past, present, future, and other-category grants, and that the signed-in user's unscoped total uses the same ledger summation path.

## Verification

- `npm run i18n:test` — PASS
- `npx tsc --noEmit` — PASS
- `npm run verify` — PASS
