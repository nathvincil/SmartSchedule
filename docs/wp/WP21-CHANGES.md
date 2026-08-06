# WP21 Changes — Complete feature tour coverage

## New replayable guides

- `grades` — teaches where Grades & GPA lives, how saved course items become score rows, how weights affect the final mark, and how to answer “what do I need?” with the free calculator.
- `flashcards` — teaches how saved syllabus/source text and topics ground a 15-card AI deck, how weak/unseen-first review and reveal/rating work, and how the Plus/Pro `studyTools` and shared AI quota gates apply.
- `pomodoro` — teaches how to open and control a focus session, configure work/break cycles, follow the automatic break transition, find the live timer on Today, and earn session XP.
- `leaderboard-xp` — teaches the persistent all-time Level display, the exact course-item/Pomodoro/streak XP rules and caps, subject-and-level cohort ranking, time windows, and server-side privacy/opt-out controls.
- `performance-analytics` — teaches course grade trends versus semester/year GPA views, empty-chart prerequisites, computed-data-only AI insights, and the honest Plus (5/month) and Pro (30/month) generation caps.

All five flows are `mandatory: false`, visible in `GuideCenter`, and each owns a new `MAJOR_TOUR_FEATURES` coverage contract. The audit now covers 10 major feature areas instead of 5.

## Navigation and spotlight behavior

`TourOverlay` resolves an anchor only with the exact selector `[data-tour="<anchor>"]`; it does not interpret arbitrary selector strings such as `[data-workspace-nav='money']`. The Workspace cards therefore keep `data-workspace-nav={item.id}` and also render `data-tour={`tour-workspace-nav-${item.id}`}` for the tour system.

Real `data-tour` anchors were added to grade score/weight inputs and the GPA/what-if areas, flashcard generation/review/reveal surfaces, Pomodoro controls and duration settings, the persistent XP summary, leaderboard ranking/privacy, Performance scope/chart/insights areas, and the always-available Today Pomodoro launcher.

Replayed guides now set an explicit `workspaceSurface` on steps. The controller emits the existing tab navigation first, then a retryable Workspace-surface event so `CourseHubScreen` opens the real Grades or Pomodoro sheet, Leaderboard or Performance view, or an available course’s Flashcard review before the overlay measures the anchor. Nested grade tabs respond to the active-anchor event. The overlay is above the full-screen Flashcard review layer, so its spotlight and controls remain visible there.

## WP20 wording sync and tier behavior

- The main welcome tour’s Workspace step now explicitly names Courses, Grades, Milestones, Leaderboard, Pomodoro, Performance, and Money as one-tap Workspace destinations.
- The Money guide now begins by spotlighting the Workspace Money card and explaining that this is the route to the Money hub. No guide targets or describes a removed Money bottom-dock tab.
- Free users see explicit upgrade guidance in the Flashcards and Performance guides. Their Plus/Pro-only control steps are removed by `requireTier` before the flow starts.
- Plus/Pro users receive the real Flashcard generation/review steps. Performance copy is tier-specific: Plus sees 5 generations/month and Pro sees 30/month, with both disclosing the additional shared Planner AI allowance.
- Grade tracking steps are Plus-gated while the GPA and target-grade calculator guidance remains available on Free, matching the product limits.

## i18n and self-test coverage

All WP21 flow titles, blurbs, changed welcome/Money copy, and step bodies have complete English, Spanish, French, German, and Portuguese translations. `GuideCenter` search/catalog rendering and `TourOverlay` now translate tour values while preserving existing literal-copy flows through the normal fallback behavior.

`scripts/onboarding-tour-self-test.ts` now verifies:

- all five flow ids, non-mandatory/listed behavior, and their five new major-feature contracts;
- WP20 welcome/Money wording and the Workspace Money first step;
- every WP21 anchor’s ownership in a real component plus the rendered Workspace anchor pattern;
- all five-language WP21 translation keys;
- Free/Plus/Pro filtering and accurate Flashcard/Performance gate and quota copy;
- the updated 21-flow, 10-major-contract coverage audit.

## Validation

Final required gate run completed successfully:

- `npm run i18n:test` — passed (`1487` literal keys checked).
- `npx tsc --noEmit` — passed.
- `npm run verify` — passed, including the 21-flow/10-major-contract onboarding tour self-test and the whole-app release gate (`18,431` scenarios, `406,614` assertions).
