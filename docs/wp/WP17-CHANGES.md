# WP17 — Per-course/semester/year performance analytics

## Prerequisite

Confirmed before implementation that WP16 had landed: `TierLimits.studyTools` already existed in `src/lib/tiers.ts`, with Free disabled and Plus/Pro enabled. WP17 reuses that definition and does not redefine it.

## Delivered scope

- Added **Performance** as the fifth `WorkspaceTabBar` entry, using the existing icon/label/`layoutId="workspace-tab"` active-pill convention.
- Added a dedicated full Performance page with the same header, back button, and tab bar pattern as Milestones and Leaderboard.
- Added a tier-first boundary. Free renders the translated `LockedTeaser`/Plus paywall treatment before course arrays are read by the analytics component; it does not render or compute chart data.
- Added a per-course cumulative grade trend over dated, graded, non-dismissed `courseItems`. Every cumulative point delegates to `courseGradeWithContract`; course target context delegates to `neededForTargetWithContract`.
- Added GPA-by-semester and GPA-by-year bar charts. Every group delegates its GPA and average-grade calculation to `computeCourseGPA` from `academicPlan.ts`.
- Added the Leaderboard-style two-level picker: a three-option course/semester/year window control and a horizontally scrollable picker for the selected course, term, or year.

## Charting approach

WP17 uses responsive plain SVG with Motion path/bar animation. This matches the existing hand-rolled chart approach in `src/components/MoneyGraph.tsx` and the app's SVG rings, avoids a new runtime dependency, and is sufficient for the bounded line/area and bar charts in this view. No charting package was added.

## Semester and year grouping

- Semester grouping uses the stored free-text `course.term` value exactly as its group key and display label. No semester schema field or normalization layer was added.
- Year grouping first parses a trailing four-digit year from `course.term`. This covers both real creation-path shapes found in the repository: inferred terms such as `Fall 2026` and the manual form's default `2026`.
- If the free-text term does not end in a year, WP17 uses the most frequent year among that course's dated, non-dismissed items. A dominant dated-item year is more representative than `createdAt` and is resilient to one stray cross-year item. Courses with neither a parseable term year nor dated items are omitted from year grouping.

## Explicit AI performance assertions

- Added `POST /api/course/insights` and the client `generatePerformanceInsights` call.
- The route accepts only a small normalized snapshot: scope/selection labels, computed trend percentages and deltas, computed GPA/average-grade series and deltas, and per-course percentage/target numbers. It does not accept syllabus, source, document, or raw course text.
- The request runs only from the translated **Generate insights** button. No effect or page-load path calls the route.
- Client access checks `TIERS[tier].limits.studyTools` and the current `aiAsksPerMonth` usage before the request. The client increments `usage.aiAsks` only after a successful response.
- Server access independently enforces `studyTools` through `serverTierFeatureGuard`.
- `/api/course/insights` is registered in `AI_ROUTE_PATHS`, assigned the real `planner` bucket in `quotaBucket()`, and limited to a 24 KB JSON body.
- Invalid payloads, provider failures, and unusable model responses call the shared `refundQuotaUsage(req, "planner", 1)` path, matching flashcard failure handling.
- Successful responses are normalized to 2–4 short sentences. Output language follows the app language; the dynamic AI sentences themselves are not translation keys.

## i18n

Added real `workspace.performance.*` translations for English, Spanish, French, German, and Portuguese covering the tab/page, scope and item pickers, charts, statistics, empty states, locked teaser, explicit generation action, loading, allowance, and failure states.

## Tests

Added `scripts/performance-analytics-self-test.ts`, exposed as `npm run performance-analytics:test` and included in the main `npm test` chain. It verifies:

- cumulative grade-trend points match `courseGradeWithContract` for known prefixes;
- semester labels/grouping and semester/year GPA values match `computeCourseGPA`;
- trailing-term year parsing and dominant dated-item fallback;
- Free exits before reading/computing chart inputs and renders the locked teaser boundary;
- the explicit button checks `aiAsksPerMonth` before the network call;
- the insights route is in `AI_ROUTE_PATHS` and maps to the shared `planner` bucket;
- a forced failed insights generation refunds the real guarded quota charge.

## Gate results

Green on the final WP17 tree:

```text
npm run i18n:test   PASS — 1,480 literal keys
npx tsc --noEmit    PASS
npm run verify      PASS — 18,432 release scenarios, 406,606 assertions, 0 network calls
```
