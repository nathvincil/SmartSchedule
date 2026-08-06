# WP18 — Pro-exclusive Performance insights allowance

## Tier allowance

- Added `TierLimits.performanceInsightsPerMonth`, using the existing `-1 = unlimited` monthly-limit convention.
- Set the explicit client limits to **Free 0**, **Plus 5**, and **Pro 30**.
- Kept `studyTools` and `aiAsksPerMonth` unchanged. A performance-insights generation therefore still requires the Plus-or-higher feature gate and still consumes the shared AI/planner allowance in addition to the new feature-specific allowance.
- Added the Pro-only `perk.performanceInsights30` perk to advertise 30 AI performance insights per month. The existing generic `perk.studyTools` wording remains shared because it does not claim that Plus and Pro have equal numeric allowances.

## Server dual-bucket enforcement

- Added `performanceInsights` to the existing `QuotaBucket`, `QuotaRecord`, and `SERVER_QUOTAS` structures with server limits **0 / 5 / 30** for Free / Plus / Pro.
- `/api/course/insights` keeps its existing `quotaBucket()` mapping to `planner`, so the shared middleware continues to reserve the general AI-cost unit before the handler runs.
- This was not the codebase's first multi-bucket route. WP18 reused the existing `reserveAdditionalQuota()` pattern already used by `/api/assistant/vision`: after `serverTierFeatureGuard(..., "studyTools")` passes, `handleCourseInsightsRequest` explicitly reserves one `performanceInsights` unit.
- If the dedicated reservation is exhausted, the handler refunds the middleware's `planner` unit and returns a typed `429 quota_exceeded` response with `quota: "performanceInsights"`, the trusted tier, and the tier limit.
- Invalid payloads, provider/model failures, and unusable model output refund both the reserved `planner` and `performanceInsights` units. Free exits through `studyTools` first, refunds only the already-reserved planner unit, and never reaches its zero dedicated allowance.

## Client usage and messaging

- Added `usage.performanceInsights` and `bumpPerformanceInsights()` beside `usage.aiAsks`. Both counters use the same persisted `usage.month` and the same `rolled()` monthly reset path.
- The reset path also normalizes older persisted/cloud usage records that do not contain the new field, treating missing dedicated usage as zero.
- `performanceInsightsBlock()` now independently checks, in order, the `studyTools` feature boundary, the shared `aiAsksPerMonth` allowance, and the dedicated `performanceInsightsPerMonth` allowance.
- A successful request increments both `usage.aiAsks` and `usage.performanceInsights`; failed or rejected requests increment neither local counter.
- The Generate insights area now displays translated remaining copy such as “3 of 5 insights left this month.”
- Shared planner exhaustion keeps the existing generic monthly AI-allowance message. Dedicated exhaustion uses separate messaging:
  - Plus: explicitly says the 5 performance insights were used and offers the Pro **5 → 30** upgrade, including a dedicated Pro paywall context.
  - Pro: says the 30 performance insights were used and to try again next month; it does not open an upgrade paywall.
- Extended the client API quota discriminator so server responses with `quota: "performanceInsights"` reach the dedicated UI path.

## i18n and perks

Added real English, Spanish, French, German, and Portuguese translations for:

- `perk.performanceInsights30`;
- the remaining-count label;
- the distinct Plus and Pro dedicated-cap messages; and
- the dedicated 5-to-30 Pro paywall title/body.

## Self-test coverage

Extended `scripts/performance-analytics-self-test.ts` to verify:

- the client and server limits are exactly Free 0, Plus 5, and Pro 30;
- Plus is blocked after 5 dedicated generations while its planner/AI allowance still has room;
- Pro is blocked after 30 while its planner/AI allowance still has room;
- the server returns the dedicated `performanceInsights` quota identity and limit;
- a forced generation failure refunds the planner reservation and leaves all five later Plus dedicated units available;
- `usage.performanceInsights` increments beside `usage.aiAsks` and resets through the same month rollover;
- Free returns the earlier `studyTools` 403, never calls the generator, and does not reach the dedicated check;
- the remaining-count and tier-specific UI paths exist; and
- the Pro-only perk and all five translations are present.

## Gate results

Green on the final WP18 tree:

```text
npm run i18n:test   PASS — 1,481 literal keys
npx tsc --noEmit    PASS
npm run verify      PASS — 18,432 release scenarios, 406,606 assertions, 0 network calls
```
